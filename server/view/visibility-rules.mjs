import {
  cardHasRule,
  getCardRuleDefinition,
  getCardSpell,
  getCardSpellSummary,
  getPlayerStatics,
} from '../card-rules.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { redactPendingInteractionsForViewer } from '../rules-state/pending-interaction.mjs'
import { hasUnusedSideboardPlayStatic } from '../rules-casting/graveyard-cast-statics.mjs'
import { getSideboardViewForSeat } from '../engine/sideboard.mjs'
import { canTapOpponentLandsForMana } from '../engine/domains/mana-rules.mjs'
import { hasNowhereToRunEffect } from '../engine/domains/combat-statics.mjs'
import { unpaidSearchLockArbiters } from '../engine/domains/zone-and-target-rules.mjs'
import {
  getCamouflagePendingDefenderSeatIds,
  isCamouflageActiveThisTurn,
} from '../engine/domains/zone-statics-and-locks.mjs'
import { canDeclineCastOffer } from '../engine/cast-offer-legality.mjs'
import { canIgnoreOpponentHexproofForTargeting, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { isFaceDownInExile, isHiddenInExile } from '../engine/exile-and-escape-helpers.mjs'
import { isCardFaceDown, isFaceDownPermanent, isFaceDownStackItem } from '../faces/face-down-identity.mjs'

export { isCardFaceDown, isFaceDownPermanent, isHiddenInExile }

// What a seat may play from its zones by a player static or turn effect, for the client's
// menus (SZ2: graveyard lands; P6.1B: Wish outside-the-game play; PS1/P6.1D: Exploration/Azusa/Fastbond).
export function getSeatPlayPermissionView(seats, turnState, seat, options = {}) {
  const statics = getPlayerStatics(seats, turnState, seat.id)
  const staticCardLandPlays = (seats ?? []).reduce((total, boardSeat) =>
    total + (boardSeat.battlefieldCards ?? []).reduce((seatTotal, card) => {
      const definition = getCardSpell(card)
      const threshold = definition?.statics?.additionalLandPlaysAtCounterThreshold
      return seatTotal + (definition?.statics?.additionalLandPlays ?? 0)
        + (boardSeat.id === seat.id && threshold
          && getCounterAmount(card, threshold.counterType) >= threshold.amount
          ? threshold.landPlays
          : 0)
    }, 0), 0)
  const additionalLandPlays = staticCardLandPlays + (statics.additionalLandPlays ?? 0)
  const battlefieldCards = seat.battlefieldCards ?? []
  const canPlayLandsFromGraveyard = statics.playLandsFromGraveyard
    || battlefieldCards.some((permanent) => cardHasRule(permanent, 'mayPlayLandsFromGraveyard') === true)
  const canSerumPowderMulligan = options.canViewHand !== false
    && (seat.handCards ?? []).some((card) => cardHasRule(card, 'serumPowderMulligan') === true)
  const hasThreefoldReplicate = battlefieldCards.some((permanent) =>
    cardHasRule(permanent, 'grantsReplicateToThreeColorSpells', seats, turnState) === true)
  const canDarksteelMonolithFreeCast = battlefieldCards.some((permanent) =>
    cardHasRule(permanent, 'mayCastColorlessSpellsFromHandWithoutManaOnceEachTurn') === true
    && permanent.darksteelMonolithFreeCastTurnNumber !== turnState.turnNumber)
  const canFistOfSunsAlternativeCost = battlefieldCards.some((permanent) =>
    cardHasRule(permanent, 'allowsAlternativeCostOfWubrg', seats, turnState) === true)
  const opponentSeatIds = (seats ?? [])
    .filter((other) => Number.isSafeInteger(other?.id) && other.id !== seat.id)
    .map((other) => other.id)
  const probeOpponentSeatIds = opponentSeatIds.length > 0
    ? opponentSeatIds
    : [seat.id === 1 ? 2 : 1]
  const canIgnoreOpponentHexproof = probeOpponentSeatIds.some((opponentSeatId) =>
    canIgnoreOpponentHexproofForTargeting(turnState, seat.id, opponentSeatId, true))
  const canIgnoreOpponentNoncreatureHexproof = probeOpponentSeatIds.some((opponentSeatId) =>
    canIgnoreOpponentHexproofForTargeting(turnState, seat.id, opponentSeatId, false))
  return {
    ...(canPlayLandsFromGraveyard ? { canPlayLandsFromGraveyard: true } : {}),
    ...(hasPlayerEffect(turnState, 'playFromOutsideGame', seat.id) || hasUnusedSideboardPlayStatic(seats, turnState, seat.id) ? { canPlayFromSideboard: true } : {}),
    ...(additionalLandPlays > 0 ? { additionalLandPlays } : {}),
    ...(statics.unlimitedLandPlays === true ? { unlimitedLandPlays: true } : {}),
    ...(canTapOpponentLandsForMana(turnState, seat.id) ? { canTapOpponentLandsForMana: true } : {}),
    ...(hasNowhereToRunEffect(seats, turnState, seat.id, true, cardHasRule, hasLostAllAbilities) ? { creaturesIgnoreHexproof: true } : {}),
    ...(canIgnoreOpponentHexproof ? { canIgnoreOpponentHexproof: true } : {}),
    ...(canIgnoreOpponentNoncreatureHexproof ? { canIgnoreOpponentNoncreatureHexproof: true } : {}),
    ...(canSerumPowderMulligan ? { canSerumPowderMulligan: true } : {}),
    ...(hasThreefoldReplicate ? { hasThreefoldReplicate: true } : {}),
    ...(canDarksteelMonolithFreeCast ? { canDarksteelMonolithFreeCast: true } : {}),
    ...(canFistOfSunsAlternativeCost ? { canFistOfSunsAlternativeCost: true } : {}),
  }
}

// Redact opponent sideboard contents: opponents see `sideboardCount` only,
// while the owning player sees `sideboard`, `sideboardCards`, and `sideboardCount`.
export function getSeatSideboardView(seat, canView) {
  return getSideboardViewForSeat(seat, canView)
}

export function shouldRevealLibraryTopCards(seats) {
  return seats.some((seat) => (seat.battlefieldCards ?? []).some((card) =>
    getCardRuleDefinition(card)?.continuousEffects?.some((effect) =>
      effect.operation?.type === 'revealTopCardOfEveryLibrary') === true))
}

// RV45S & #346: a card an effect offers to cast comes with its client spell summary (targets,
// optional/additional costs, and multi-face summaries) so `#rules-cast-dialog` renders cleanly
// without mutating the server-side definition on `pendingKeywordChoice`.
function withOfferedFaces(pendingChoice, seat, seats = [], turnState = null) {
  if (pendingChoice.decision?.type !== 'castOffer') return pendingChoice
  const options = pendingChoice.decision.options.map((option) => {
    if (!option.spellCard?.rulesSpell) return option
    const summary = getCardSpellSummary(option.spellCard, [], {}, seat.id)
    if (!summary) return option
    return {
      ...option,
      spellCard: {
        ...option.spellCard,
        rulesSpell: { ...option.spellCard.rulesSpell, ...summary },
      },
    }
  })
  const decision = pendingChoice.decision
  const refreshedDecline = decision.mustCast === true && Array.isArray(seats) && seats.length > 0 && turnState
    ? {
      canDeclineMustCast: canDeclineCastOffer(
        seats,
        turnState,
        Number.isSafeInteger(decision.chooserSeatId)
          ? decision
          : { ...decision, chooserSeatId: pendingChoice.chooserSeatId ?? seat?.id },
      ),
    }
    : {}
  return { ...pendingChoice, decision: { ...decision, options, ...refreshedDecline } }
}

export function isPublicScope(viewerSeatId) {
  return viewerSeatId === null || viewerSeatId === undefined
}

function getViewerVisibleSeatIds(seats, turnState, viewerSeatId) {
  if (isPublicScope(viewerSeatId)) return []
  const ids = [viewerSeatId]
  const ctrl = turnState?.controlledPlayerTurn
  if (ctrl && ctrl.controllerSeatId === viewerSeatId && Number.isInteger(ctrl.targetSeatId) && !ids.includes(ctrl.targetSeatId)) {
    ids.push(ctrl.targetSeatId)
  }
  return ids
}

export function canViewerSeeSeatPrivateZones(seats, turnState, viewerSeatId, seat) {
  if (!seat || isPublicScope(viewerSeatId)) return false
  return getViewerVisibleSeatIds(seats, turnState, viewerSeatId).includes(seat.id)
}

export function canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, ownerSeat, card) {
  if (!card || typeof card !== 'object') return false
  if (!isFaceDownPermanent(card)) return true
  if (isPublicScope(viewerSeatId)) return false
  if (canViewerSeeSeatPrivateZones(seats, turnState, viewerSeatId, ownerSeat)) return true
  const viewerSeat = (seats ?? []).find((seat) => seat?.id === viewerSeatId) ?? null
  if (!viewerSeat || !ownerSeat) return false
  return shouldRevealFaceDownCreatureIdentityToSeat(viewerSeat, ownerSeat, card, turnState)
}

export function canViewerSeeExileCardIdentity(seats, turnState, viewerSeatId, card) {
  if (!card || typeof card !== 'object') return false
  if (isFaceDownInExile(card)) {
    if (isPublicScope(viewerSeatId)) return false
    const visibleIds = getViewerVisibleSeatIds(seats, turnState, viewerSeatId)
    return !isHiddenInExile(seats, card, visibleIds)
  }
  return true
}

export function canViewerSeeStackItemIdentity(seats, turnState, viewerSeatId, item) {
  if (!item) return false
  if (!isFaceDownStackItem(item)) return true
  if (isPublicScope(viewerSeatId)) return false
  const controllerSeat = (seats ?? []).find((s) => s?.id === item.controllerSeatId)
  return canViewerSeeSeatPrivateZones(seats, turnState, viewerSeatId, controllerSeat)
}

function buildCardPreviewLookup(seats, viewerSeat = null, turnState = null, { includeHidden = false } = {}) {
  const byId = new Map()
  if (!Array.isArray(seats)) return byId
  const viewerSeatId = Number.isSafeInteger(viewerSeat?.id) ? viewerSeat.id : null
  const register = (card) => {
    if (!card || typeof card.id !== 'string' || !card.id || byId.has(card.id)) return
    const imageUrl = card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl
    if (typeof imageUrl === 'string' && imageUrl.length > 0) {
      byId.set(card.id, {
        imageUrl,
        ...(typeof card.name === 'string' ? { cardName: card.name } : {}),
      })
    }
  }
  for (const seat of seats) {
    for (const zone of [
      seat?.mainDeck,
      seat?.handCards,
      seat?.graveyardCards,
      seat?.sideboardCards,
    ]) {
      if (!Array.isArray(zone)) continue
      for (const card of zone) register(card)
    }
    if (Array.isArray(seat?.battlefieldCards)) {
      for (const card of seat.battlefieldCards) {
        if (includeHidden || canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, card)) {
          register(card)
        }
      }
    }
    if (Array.isArray(seat?.exileCards)) {
      for (const card of seat.exileCards) {
        if (includeHidden || canViewerSeeExileCardIdentity(seats, turnState, viewerSeatId, card)) {
          register(card)
        }
      }
    }
    register(seat?.commanderCard)
    register(seat?.partnerCommanderCard)
    register(seat?.companionCard)
    for (const group of seat?.phasedOutPermanentGroups ?? []) {
      for (const entry of group?.cards ?? []) {
        if (entry?.card && (includeHidden || canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, entry.card))) {
          register(entry.card)
        }
      }
    }
  }
  return byId
}

function withDecisionCardPreviews(pendingChoice, seats, viewerSeat = null, turnState = null) {
  const decision = pendingChoice?.decision
  if (!decision || !Array.isArray(seats) || seats.length === 0) return pendingChoice
  if (decision.type === 'look' && Array.isArray(decision.cards)) {
    const previews = buildCardPreviewLookup(seats, viewerSeat, turnState, { includeHidden: true })
    if (previews.size === 0) return pendingChoice
    let changed = false
    const cards = decision.cards.map((card) => {
      const preview = previews.get(card?.id)
      if (!preview) return card
      changed = true
      return { ...card, imageUrl: preview.imageUrl }
    })
    return changed ? { ...pendingChoice, decision: { ...decision, cards } } : pendingChoice
  }
  const previews = buildCardPreviewLookup(seats, viewerSeat, turnState)
  if (previews.size === 0) return pendingChoice
  const previewsByName = new Map()
  for (const preview of previews.values()) {
    if (preview?.cardName && !previewsByName.has(preview.cardName)) {
      previewsByName.set(preview.cardName, preview)
    }
  }
  if (decision.type === 'chooseOption' && Array.isArray(decision.options)) {
    let changed = false
    const options = decision.options.map((option) => {
      const preview = previews.get(option?.value)
        ?? (decision.cardPreviewByName === true ? previewsByName.get(option?.value) : undefined)
      if (!preview) return option
      changed = true
      return { ...option, ...preview }
    })
    return changed ? { ...pendingChoice, decision: { ...decision, options } } : pendingChoice
  }
  if (decision.type === 'chooseName' && Array.isArray(decision.suggestions) && decision.suggestions.length > 0) {
    const suggestionCards = decision.suggestions
      .map((name) => {
        const preview = previewsByName.get(name)
        return preview?.imageUrl ? { name, imageUrl: preview.imageUrl } : null
      })
      .filter(Boolean)
    if (suggestionCards.length > 0) {
      return { ...pendingChoice, decision: { ...decision, suggestionCards } }
    }
  }
  if ((decision.type === 'chooseObjects' || decision.type === 'orderObjects') && Array.isArray(decision.options)) {
    let changed = false
    const options = decision.options.map((option) => {
      const preview = previews.get(option?.id)
      if (!preview) return option
      changed = true
      return { ...option, imageUrl: preview.imageUrl }
    })
    return changed ? { ...pendingChoice, decision: { ...decision, options } } : pendingChoice
  }
  return pendingChoice
}

export function getPendingRulesChoiceForSeat(seat, pendingChoice, canActForSeat, seats = [], turnState = null) {
  return canActForSeat(seat) && pendingChoice?.chooserSeatId === seat.id
    ? withDecisionCardPreviews(withOfferedFaces(pendingChoice, seat, seats, turnState), seats, seat, turnState)
    : null
}

function resolveGuardianAngelTargetName(entry, seats, viewerSeat = null, turnState = null) {
  if (!Array.isArray(seats)) return undefined
  if (typeof entry?.targetCardId === 'string') {
    const viewerSeatId = Number.isSafeInteger(viewerSeat?.id) ? viewerSeat.id : null
    for (const seat of seats) {
      const hit = (seat?.battlefieldCards ?? []).find((card) => card.id === entry.targetCardId)
      if (hit) {
        if (!canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, hit)) {
          return 'Face-down creature'
        }
        if (hit.name) return hit.name
      }
    }
  }
  if (Number.isSafeInteger(entry?.targetSeatId)) {
    const targetSeat = seats.find((seat) => seat.id === entry.targetSeatId)
    if (targetSeat) return targetSeat.playerName ?? `Seat ${targetSeat.id}`
  }
  return undefined
}

export function getPublicTurnState(turnState, viewerSeatId = null, seats = null) {
  const redacted = redactPendingInteractionsForViewer(turnState, viewerSeatId)
  if (!redacted || typeof redacted !== 'object') return redacted
  let publicState = { ...redacted }
  if (Array.isArray(publicState.planarDeck)) {
    const { planarDeck, ...withoutPlanarDeck } = publicState
    publicState = { ...withoutPlanarDeck, planarDeckCount: planarDeck.length }
  }
  // Project CR 116.2 special actions from the original turnState (which holds Symbol-keyed buckets).
  delete publicState.p63dGuardianAngelActions
  delete publicState.persistedPlayerGameStats
  delete publicState.persistedGameDamageHistory
  delete publicState.persistedCreatureAttackCounts
  const viewerSeat = Array.isArray(seats) && Number.isSafeInteger(viewerSeatId)
    ? seats.find((seat) => seat?.id === viewerSeatId) ?? null
    : null
  const activeGuardianAngel = Array.isArray(turnState?.p63dGuardianAngelActions)
    ? turnState.p63dGuardianAngelActions
      .filter((entry) => entry && entry.turnNumber === turnState.turnNumber)
      .map((entry) => {
        const targetName = resolveGuardianAngelTargetName(entry, seats, viewerSeat, turnState)
        return {
          id: entry.id,
          seatId: entry.seatId,
          ...(typeof entry.targetCardId === 'string' ? { targetCardId: entry.targetCardId } : {}),
          ...(Number.isSafeInteger(entry.targetSeatId) ? { targetSeatId: entry.targetSeatId } : {}),
          ...(targetName ? { targetName } : {}),
          manaCost: { generic: 1 },
        }
      })
    : []
  if (activeGuardianAngel.length > 0) {
    publicState.guardianAngelActions = activeGuardianAngel
  }
  const unpaidQuenchableFire = Array.isArray(turnState?.pendingPayBeforeStepEffects)
    ? turnState.pendingPayBeforeStepEffects
      .filter((entry) => entry && entry.paid !== true)
      .map((entry) => ({
        id: entry.id,
        controllerSeatId: entry.controllerSeatId,
        payerSeatId: entry.payerSeatId,
        manaCost: entry.manaCost ?? { blue: 1 },
        paid: false,
        label: entry.label ?? 'Quenchable Fire: Pay {U} before upkeep to prevent 3 additional damage.',
      }))
    : []
  if (unpaidQuenchableFire.length > 0) {
    publicState.pendingPayBeforeStepEffects = unpaidQuenchableFire
  } else {
    delete publicState.pendingPayBeforeStepEffects
  }
  if (Array.isArray(seats) && Number.isSafeInteger(viewerSeatId) && turnState?.rulesEnabled !== false && !turnState?.gameOver) {
    const unpaidArbiters = unpaidSearchLockArbiters(seats, turnState, viewerSeatId, cardHasRule)
    if (unpaidArbiters.length > 0) {
      publicState.searchLockExemptions = unpaidArbiters.map(({ card, seat: ownerSeat }) => ({
        cardId: card.id,
        cardName: card.name,
        controllerSeatId: ownerSeat.id,
        manaCost: { generic: 2 },
      }))
    }
  }
  if (isCamouflageActiveThisTurn(turnState)) {
    publicState.camouflageActiveThisTurn = true
    const defenderIds = getCamouflagePendingDefenderSeatIds(turnState)
    if (defenderIds.length > 0) {
      publicState.camouflagePendingDefenderSeatIds = defenderIds
    }
  }
  const stack = Array.isArray(publicState.subgameStack) ? publicState.subgameStack : null
  if (!stack) return publicState
  const { subgameStack: _hidden, ...rest } = publicState
  if (stack.length === 0) return rest
  const top = stack.at(-1)
  return {
    ...rest,
    subgameDepth: stack.length,
    subgameSourceName: top?.sourceName ?? 'Subgame',
    subgameStartingLife: top?.startingLife ?? 40,
    subgameParentBoards: stack.map((frame, index) => ({
      depth: index,
      label: index === 0 ? 'Main Game' : `Subgame (Depth ${index})`,
      sourceName: frame?.sourceName ?? 'Subgame',
      turnNumber: frame?.parentTurnState?.turnNumber ?? 0,
      seats: (frame?.parentSeats ?? [])
        .filter((s) => s && (s.resumeToken || s.playerName))
        .map((s) => ({
          id: s.id,
          playerName: s.playerName ?? `Seat ${s.id}`,
          lifeTotal: s.lifeTotal ?? 40,
          isEliminated: s.isEliminated === true,
          poisonCounters: s.poisonCounters ?? 0,
          ticketCounters: s.ticketCounters ?? 0,
          handCount: Array.isArray(s.handCards) ? s.handCards.length : (s.handCount ?? 0),
          deckCount: Array.isArray(s.mainDeck) ? s.mainDeck.length : (s.deckCount ?? 0),
          graveyardCount: Array.isArray(s.graveyardCards) ? s.graveyardCards.length : (s.graveyardCount ?? 0),
          battlefieldCards: (s.battlefieldCards ?? []).map((c) => ({
            id: c.id,
            name: c.isFlipped ? 'Face-down permanent' : (c.name ?? 'Permanent'),
            type_line: c.isFlipped ? 'Creature' : (c.type_line ?? ''),
            tapped: (c.rotation ?? 0) === 90,
          })),
        })),
    })),
  }
}

// A stack object as every player may see it: an effect paused for a decision
// keeps its continuation (the pending decision and its bindings, which can
// name hidden cards) on the server only. The chooser gets the decision as
// their pending choice.
export function getPublicStackObject(item) {
  if (!item?.instructions?.some((instruction) => instruction?.effectContinuation)) return item
  return {
    ...item,
    instructions: item.instructions.map((instruction) => {
      if (!instruction?.effectContinuation) return instruction
      const { effectContinuation: _hidden, ...publicInstruction } = instruction
      return publicInstruction
    }),
  }
}

export function canLookAtOpponentsFaceDownCreatures(seat, turnState = null) {
  return (seat?.battlefieldCards ?? []).some((card) =>
    cardHasRule(card, 'lookAtOpponentsFaceDownCreatures') === true)
    || Boolean(turnState && hasPlayerEffect(turnState, 'lookAtOpponentsFaceDownCreatures', seat?.id))
}

export function shouldRevealFaceDownCreatureIdentityToSeat(viewerSeat, cardSeat, card, turnState = null) {
  return Boolean(viewerSeat && cardSeat && viewerSeat.id !== cardSeat.id
    && (card?.isMorphedFaceDown === true || card?.isDisguisedFaceDown === true
      || card?.isCloakedFaceDown === true || card?.isManifestedFaceDown === true)
    && canLookAtOpponentsFaceDownCreatures(viewerSeat, turnState))
}
