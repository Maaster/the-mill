import {
  cardHasRule,
  getCardRuleDefinition,
  getCardSpell,
  getCardSpellSummary,
  getPlayerStatics,
} from '../card-rules.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { findPlayerEffects, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { redactPendingInteractionsForViewer } from '../rules-state/pending-interaction.mjs'
import { hasUnusedSideboardPlayStatic } from '../rules-casting/graveyard-cast-statics.mjs'
import { getSeatSideboardCards, getSideboardViewForSeat } from '../engine/sideboard.mjs'
import { canTapOpponentLandsForMana } from '../engine/domains/mana-rules.mjs'
import { hasNowhereToRunEffect } from '../engine/domains/combat-statics.mjs'
import { isPeaceTalksBlockingAttack } from '../engine/domains/ability-grants-and-emblems.mjs'
import {
  isProtectedPlayerFromSourceSeat,
  redactSecretChoiceForViewer,
} from '../engine/domains/choices-and-players.mjs'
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
  const canIgnoreOpponentPlayerHexproof = probeOpponentSeatIds.some((opponentSeatId) =>
    canIgnoreOpponentHexproofForTargeting(turnState, seat.id, opponentSeatId, false, true))
  const playerHasShroud = Boolean(
    statics.shroud
    || (seat.protectionFromEverything
      && Number.isSafeInteger(turnState?.turnNumber)
      && turnState.turnNumber >= seat.protectionFromEverything.activeFromTurnNumber),
  )
  const playerHasHexproof = Boolean(
    statics.hexproof
    || battlefieldCards.some((permanent) =>
      cardHasRule(permanent, 'grantsHexproofToController', seats, turnState) === true),
  )
  const playerProtectionFromOpponents = Boolean(
    probeOpponentSeatIds.some((opponentSeatId) =>
      isProtectedPlayerFromSourceSeat(seat.id, opponentSeatId, seats, turnState, cardHasRule, hasLostAllAbilities)),
  )
  const playerProtections = Array.isArray(statics.protections) && statics.protections.length > 0
    ? statics.protections
    : undefined
  const playerHexproofFrom = Array.isArray(statics.hexproofFrom) && statics.hexproofFrom.length > 0
    ? statics.hexproofFrom
    : undefined
  const playerHexproofFromColors = [...new Set(
    findPlayerEffects(turnState, 'hexproofFromColors', seat.id)
      .flatMap((eff) => Array.isArray(eff.colors) ? eff.colors : []),
  )]
  const creaturesCantBeTargetedByColorSpells = [...new Set(
    findPlayerEffects(turnState, 'creaturesCantBeTargetedByColorSpells', seat.id)
      .flatMap((eff) => Array.isArray(eff.colors) ? eff.colors : []),
  )]
  const controlsTomikLandShield = battlefieldCards.some((permanent) =>
    cardHasRule(permanent, 'landsAndGraveyardLandsHexproofFromOpponents', seats, turnState) === true
    && !hasLostAllAbilities(permanent, seats, turnState))
  return {
    ...(canPlayLandsFromGraveyard ? { canPlayLandsFromGraveyard: true } : {}),
    ...(hasPlayerEffect(turnState, 'playFromOutsideGame', seat.id) || hasUnusedSideboardPlayStatic(seats, turnState, seat.id) ? { canPlayFromSideboard: true } : {}),
    ...(additionalLandPlays > 0 ? { additionalLandPlays } : {}),
    ...(statics.unlimitedLandPlays === true ? { unlimitedLandPlays: true } : {}),
    ...(canTapOpponentLandsForMana(turnState, seat.id) ? { canTapOpponentLandsForMana: true } : {}),
    ...(hasNowhereToRunEffect(seats, turnState, seat.id, true, cardHasRule, hasLostAllAbilities) ? { creaturesIgnoreHexproof: true } : {}),
    ...(canIgnoreOpponentHexproof ? { canIgnoreOpponentHexproof: true } : {}),
    ...(canIgnoreOpponentNoncreatureHexproof ? { canIgnoreOpponentNoncreatureHexproof: true } : {}),
    ...(canIgnoreOpponentPlayerHexproof ? { canIgnoreOpponentPlayerHexproof: true } : {}),
    ...(playerHasShroud ? { playerHasShroud: true } : {}),
    ...(playerHasHexproof ? { playerHasHexproof: true } : {}),
    ...(playerProtectionFromOpponents ? { playerProtectionFromOpponents: true } : {}),
    ...(playerProtections ? { playerProtections } : {}),
    ...(playerHexproofFrom ? { playerHexproofFrom } : {}),
    ...(playerHexproofFromColors.length > 0 ? { playerHexproofFromColors } : {}),
    ...(creaturesCantBeTargetedByColorSpells.length > 0 ? { creaturesCantBeTargetedByColorSpells } : {}),
    ...(controlsTomikLandShield ? { controlsTomikLandShield: true } : {}),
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

function buildInspectableCardSnapshot(card, viewerSeatId = null) {
  if (!card || typeof card !== 'object') return undefined
  const safeCard = card.secretChoice ? redactSecretChoiceForViewer({ ...card }, viewerSeatId) : card
  const imageUrl = safeCard.isTransformed && safeCard.backImageUrl
    ? safeCard.backImageUrl
    : safeCard.imageUrl
  if (typeof imageUrl !== 'string' || imageUrl.length === 0) return undefined
  return {
    id: typeof safeCard.id === 'string' && safeCard.id ? safeCard.id : String(safeCard.name ?? 'card'),
    name: typeof safeCard.name === 'string' ? safeCard.name : 'Card',
    type_line: typeof safeCard.type_line === 'string' ? safeCard.type_line : '',
    scryfall_uri: typeof safeCard.scryfall_uri === 'string' ? safeCard.scryfall_uri : '',
    imageUrl,
    ...(typeof safeCard.backImageUrl === 'string' && safeCard.backImageUrl ? { backImageUrl: safeCard.backImageUrl } : {}),
    ...(safeCard.isTransformed === true ? { isTransformed: true } : {}),
    ...(typeof safeCard.mana_cost === 'string' ? { mana_cost: safeCard.mana_cost } : {}),
    ...(Number.isFinite(safeCard.cmc) ? { cmc: safeCard.cmc } : {}),
    ...(typeof safeCard.oracle_text === 'string' ? { oracle_text: safeCard.oracle_text } : {}),
    ...(safeCard.power !== undefined ? { power: String(safeCard.power) } : {}),
    ...(safeCard.toughness !== undefined ? { toughness: String(safeCard.toughness) } : {}),
    ...(safeCard.loyalty !== undefined ? { loyalty: String(safeCard.loyalty) } : {}),
    ...(safeCard.defense !== undefined ? { defense: String(safeCard.defense) } : {}),
    ...(Array.isArray(safeCard.keywords) ? { keywords: safeCard.keywords } : {}),
    ...(Array.isArray(safeCard.colors) ? { colors: safeCard.colors } : {}),
    ...(Array.isArray(safeCard.card_faces) ? { card_faces: safeCard.card_faces } : {}),
    ...(Number.isSafeInteger(safeCard.ownerSeatId) ? { ownerSeatId: safeCard.ownerSeatId } : {}),
  }
}

function buildCardPreviewLookup(seats, viewerSeat = null, turnState = null, { includeHidden = false } = {}) {
  const byId = new Map()
  if (!Array.isArray(seats)) return byId
  const viewerSeatId = Number.isSafeInteger(viewerSeat?.id) ? viewerSeat.id : null
  const register = (card, zone, seatId, keyId = card?.id) => {
    if (!card || typeof keyId !== 'string' || !keyId || byId.has(keyId)) return
    const imageUrl = card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl
    if (typeof imageUrl === 'string' && imageUrl.length > 0) {
      const cardSnapshot = buildInspectableCardSnapshot(card, viewerSeatId)
      byId.set(keyId, {
        imageUrl,
        ...(typeof card.name === 'string' ? { cardName: card.name } : {}),
        ...(cardSnapshot ? { cardSnapshot } : {}),
        ...(typeof zone === 'string' ? { zone } : {}),
        ...(Number.isSafeInteger(seatId) ? { seatId } : {}),
      })
    }
  }
  for (const seat of seats) {
    const seatId = seat?.id
    const zonePairs = [
      [seat?.mainDeck, 'library'],
      [seat?.handCards, 'hand'],
      [seat?.graveyardCards, 'graveyard'],
      [seat?.sideboardCards, 'sideboard'],
      [getSeatSideboardCards(seat), 'sideboard'],
    ]
    for (const [zoneCards, zoneName] of zonePairs) {
      if (!Array.isArray(zoneCards)) continue
      for (const card of zoneCards) register(card, zoneName, seatId)
    }
    if (Array.isArray(seat?.battlefieldCards)) {
      for (const card of seat.battlefieldCards) {
        if (includeHidden || canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, card)) {
          register(card, 'battlefield', seatId)
        }
      }
    }
    if (Array.isArray(seat?.exileCards)) {
      for (const card of seat.exileCards) {
        if (includeHidden || canViewerSeeExileCardIdentity(seats, turnState, viewerSeatId, card)) {
          register(card, 'exile', seatId)
        }
      }
    }
    register(seat?.commanderCard, 'command', seatId)
    register(seat?.partnerCommanderCard, 'command', seatId)
    register(seat?.companionCard, 'command', seatId)
    for (const group of seat?.phasedOutPermanentGroups ?? []) {
      for (const entry of group?.cards ?? []) {
        if (entry?.card && (includeHidden || canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, entry.card))) {
          register(entry.card, 'battlefield', entry.controllerSeatId ?? seatId)
        }
      }
    }
  }
  for (const item of turnState?.stack ?? []) {
    if (!item?.cardSnapshot) continue
    if (includeHidden || canViewerSeeStackItemIdentity(seats, turnState, viewerSeatId, item)) {
      if (typeof item.id === 'string' && item.id) {
        register(item.cardSnapshot, 'stack', item.controllerSeatId, item.id)
      }
      register(item.cardSnapshot, 'stack', item.controllerSeatId)
    }
  }
  return byId
}

const PREFIXED_OPTION_CARD_RE = /^(?:card|stack|library|graveyard|hand|exile|sideboard|lesson|return):(.+)$/i
const NON_CARD_OPTION_VALUES = new Set(['decline', '__decline__', 'none', 'fail', 'keep', 'pay', 'learn', 'discard-draw'])
const DEDICATED_SEARCH_OPS = new Set([
  'chooseOutsideGame',
  'celestialReunionSearch',
  'p64aSearchMultiZoneNamedToBattlefield',
  'p64eMimeofacture',
  'p64fScholarshipSponsor',
  'p64fWildPairSearch',
])

function resolvePendingContinuation(pendingChoice, turnState) {
  const procedure = typeof pendingChoice?.procedureId === 'string' && turnState?.pendingProcedure?.id === pendingChoice.procedureId
    ? turnState.pendingProcedure
    : null
  if (procedure) return { procedure, continuation: procedure.continuation ?? null }
  if (typeof pendingChoice?.stackObjectId === 'string' && Number.isSafeInteger(pendingChoice.instructionIndex)) {
    const stackObj = (turnState?.stack ?? []).find((item) => item?.id === pendingChoice.stackObjectId)
    return {
      procedure: null,
      continuation: stackObj?.instructions?.[pendingChoice.instructionIndex]?.effectContinuation ?? null,
    }
  }
  return { procedure: null, continuation: null }
}

function registerContinuationHeldCards(previews, continuation, fallbackSeatId) {
  for (const frame of continuation?.frames ?? []) {
    const st = frame?.state
    if (!st || typeof st !== 'object') continue
    for (const bucket of [st.looked, st.remaining, st.cards, st.card ? [st.card] : null]) {
      if (!Array.isArray(bucket)) continue
      for (const card of bucket) {
        if (!card || typeof card.id !== 'string' || !card.imageUrl || previews.has(card.id)) continue
        const cardSnapshot = buildInspectableCardSnapshot(card, fallbackSeatId)
        previews.set(card.id, {
          imageUrl: card.imageUrl,
          ...(typeof card.name === 'string' && card.name ? { cardName: card.name } : {}),
          ...(cardSnapshot ? { cardSnapshot } : {}),
          zone: 'library',
          ...(Number.isSafeInteger(card.ownerSeatId ?? fallbackSeatId) ? { seatId: card.ownerSeatId ?? fallbackSeatId } : {}),
        })
      }
    }
  }
}

function extractOptionLookupKey(rawValue) {
  if (typeof rawValue !== 'string' || !rawValue) return ''
  const match = PREFIXED_OPTION_CARD_RE.exec(rawValue)
  return match ? match[1] : rawValue
}

function classifyPendingDecisionUiGroup(pendingChoice, seats, turnState, previews) {
  const decision = pendingChoice?.decision
  if (!decision) return 'decision'

  const { procedure, continuation } = resolvePendingContinuation(pendingChoice, turnState)
  if (procedure) {
    if (procedure.kind === 'activationTarget') return 'targeting'
    if (procedure.kind === 'triggerTarget') {
      const topFrame = continuation?.frames?.at(-1)
      const step = topFrame?.steps?.[topFrame.pc]
      if (step?.bind === 'triggerMode' || step?.bind === 'triggerDivision' || decision.type === 'distribute') {
        return 'decision'
      }
      return 'targeting'
    }
  }

  const topFrame = continuation?.frames?.at(-1)
  const activeStep = topFrame?.steps?.[topFrame.pc]
  if (activeStep?.do === 'chooseTarget' || activeStep?.op === 'changeTargets') return 'targeting'
  if (activeStep?.op && DEDICATED_SEARCH_OPS.has(activeStep.op)) return 'search'
  if (activeStep?.op === 'p64dChocoDig' && (topFrame?.state?.phase ?? 'hand') === 'hand') return 'search'
  if (activeStep?.op === 'p64eTransmuteArtifact' && topFrame?.state?.phase === 'search') return 'search'
  if (activeStep?.do === 'chooseObjects' || activeStep?.do === 'chooseOption') {
    const from = activeStep.from
    const zones = from?.cards?.zones
    if (Array.isArray(zones) && zones.length > 0 && zones.every((z) => z?.zone === 'library' || z?.zone === 'sideboard')) {
      return 'search'
    }
    if (from?.in === 'library' || from?.in === 'sideboard') {
      return 'search'
    }
    if (typeof from?.binding === 'string' && continuation?.bindings?.[from.binding]) {
      const boundEntries = [continuation.bindings[from.binding]].flat().filter(Boolean)
      const resolvedZones = boundEntries
        .map((entry) => previews.get(entry?.cardId)?.zone)
        .filter(Boolean)
      if (resolvedZones.length > 0 && resolvedZones.every((z) => z === 'library' || z === 'sideboard')) {
        return 'search'
      }
    }
  }

  if (decision.type === 'chooseObjects' && Array.isArray(decision.options) && decision.options.length > 0) {
    const resolvedZones = decision.options.map((opt) => previews.get(opt?.id)?.zone).filter(Boolean)
    if (resolvedZones.length === decision.options.length
      && resolvedZones.every((z) => z === 'library' || z === 'sideboard')) {
      return 'search'
    }
  }
  if (decision.type === 'chooseOption' && Array.isArray(decision.options) && decision.options.length > 0) {
    const nonDecline = decision.options.filter((opt) => !NON_CARD_OPTION_VALUES.has(opt?.value))
    const resolvedZones = nonDecline
      .map((opt) => {
        const raw = typeof opt?.value === 'string' ? opt.value : ''
        const prefixZone = /^(library|sideboard|graveyard|hand|exile):/i.exec(raw)?.[1]?.toLowerCase()
        return prefixZone ?? previews.get(extractOptionLookupKey(raw))?.zone
      })
      .filter(Boolean)
    if (nonDecline.length > 0 && resolvedZones.length === nonDecline.length
      && resolvedZones.every((z) => z === 'library' || z === 'sideboard')) {
      return 'search'
    }
  }
  if (
    (decision.type === 'chooseObjects' || decision.type === 'chooseOption')
    && typeof decision.prompt === 'string'
  ) {
    if (
      Number(decision.max ?? 1) === 1
      && /\btop\s+(?:[a-z0-9]+\s+)?cards?\s+of\s+(?:your|their|his or her|a|target player's|[a-z0-9_'-]+'s)\s+library\b/i.test(decision.prompt)
    ) {
      return 'search'
    }
    if (/\bsearch\s+(?:your|their|his or her|a|target player's|seat\s+\d+'s|[a-z0-9_'-]+'s)\s+(?:library|graveyard,\s*hand,\s*and\s*library)\b/i.test(decision.prompt)) {
      return 'search'
    }
  }

  return 'decision'
}

function withDecisionCardPreviews(pendingChoice, seats, viewerSeat = null, turnState = null) {
  const decision = pendingChoice?.decision
  if (!decision || !Array.isArray(seats) || seats.length === 0) return pendingChoice
  if (decision.type === 'look' && Array.isArray(decision.cards)) {
    const previews = buildCardPreviewLookup(seats, viewerSeat, turnState, { includeHidden: true })
    let changed = false
    const cards = decision.cards.map((card) => {
      const preview = previews.get(card?.id)
      if (!preview) return card
      changed = true
      return {
        ...card,
        imageUrl: preview.imageUrl,
        ...(preview.cardSnapshot ? { cardSnapshot: preview.cardSnapshot } : {}),
        ...(preview.zone ? { zone: preview.zone } : {}),
      }
    })
    return {
      ...pendingChoice,
      uiGroup: 'decision',
      ...(changed ? { decision: { ...decision, cards } } : {}),
    }
  }
  const previews = buildCardPreviewLookup(seats, viewerSeat, turnState)
  const { continuation } = resolvePendingContinuation(pendingChoice, turnState)
  if (continuation && viewerSeat?.id === pendingChoice?.chooserSeatId) {
    registerContinuationHeldCards(previews, continuation, pendingChoice?.chooserSeatId)
  }
  const uiGroup = classifyPendingDecisionUiGroup(pendingChoice, seats, turnState, previews)
  if (previews.size === 0 && decision.type !== 'chooseOption') return { ...pendingChoice, uiGroup }
  const previewsByName = new Map()
  for (const preview of previews.values()) {
    if (preview?.cardName && !previewsByName.has(preview.cardName)) {
      previewsByName.set(preview.cardName, preview)
    }
  }
  if (decision.type === 'chooseOption' && Array.isArray(decision.options)) {
    let changed = false
    const options = decision.options.map((option) => {
      const rawValue = typeof option?.value === 'string' ? option.value : ''
      if (rawValue.startsWith('seat:')) {
        const parsedSeatId = Number(rawValue.slice('seat:'.length))
        if (Number.isSafeInteger(parsedSeatId)) {
          changed = true
          return { ...option, seatId: parsedSeatId }
        }
      }
      const lookupKey = extractOptionLookupKey(rawValue)
      const preview = previews.get(lookupKey)
        ?? (decision.cardPreviewByName === true ? previewsByName.get(rawValue) : undefined)
      if (!preview) return option
      changed = true
      const explicitZone = /^(library|graveyard|hand|exile|sideboard):/i.exec(rawValue)?.[1]?.toLowerCase()
      return {
        ...option,
        ...preview,
        ...(explicitZone ? { zone: explicitZone } : {}),
      }
    })
    return {
      ...pendingChoice,
      uiGroup,
      ...(changed ? { decision: { ...decision, options } } : {}),
    }
  }
  if (decision.type === 'chooseName' && Array.isArray(decision.suggestions) && decision.suggestions.length > 0) {
    const suggestionCards = []
    const suggestionCardSnapshots = {}
    for (const name of decision.suggestions) {
      const preview = previewsByName.get(name)
      if (preview?.imageUrl) {
        suggestionCards.push({ name, imageUrl: preview.imageUrl })
        if (preview.cardSnapshot) {
          suggestionCardSnapshots[name] = preview.cardSnapshot
        }
      }
    }
    if (suggestionCards.length > 0) {
      return {
        ...pendingChoice,
        uiGroup,
        decision: {
          ...decision,
          suggestionCards,
          ...(Object.keys(suggestionCardSnapshots).length > 0 ? { suggestionCardSnapshots } : {}),
        },
      }
    }
  }
  if ((decision.type === 'chooseObjects' || decision.type === 'orderObjects') && Array.isArray(decision.options)) {
    let changed = false
    const options = decision.options.map((option) => {
      const preview = previews.get(option?.id)
      if (!preview) return option
      changed = true
      return {
        ...option,
        imageUrl: preview.imageUrl,
        ...(preview.cardSnapshot ? { cardSnapshot: preview.cardSnapshot } : {}),
        ...(preview.zone ? { zone: preview.zone } : {}),
        ...(option.seatId === undefined && Number.isSafeInteger(preview.seatId) ? { seatId: preview.seatId } : {}),
      }
    })
    return {
      ...pendingChoice,
      uiGroup,
      ...(changed ? { decision: { ...decision, options } } : {}),
    }
  }
  if (decision.type === 'distribute' && Array.isArray(decision.options)) {
    let changed = false
    const options = decision.options.map((option) => {
      const rawValue = typeof option?.value === 'string' ? option.value : ''
      const cardKey = rawValue.startsWith('card:') ? rawValue.slice('card:'.length) : rawValue
      const preview = previews.get(cardKey)
      if (!preview) return option
      changed = true
      return {
        ...option,
        imageUrl: preview.imageUrl,
        ...(preview.cardName ? { cardName: preview.cardName } : {}),
        ...(preview.cardSnapshot ? { cardSnapshot: preview.cardSnapshot } : {}),
        ...(preview.zone ? { zone: preview.zone } : {}),
        ...(Number.isSafeInteger(preview.seatId) ? { seatId: preview.seatId } : {}),
      }
    })
    return {
      ...pendingChoice,
      uiGroup,
      ...(changed ? { decision: { ...decision, options } } : {}),
    }
  }
  return { ...pendingChoice, uiGroup }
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
  if (isPeaceTalksBlockingAttack(turnState)) {
    publicState.peaceTalksActive = true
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
