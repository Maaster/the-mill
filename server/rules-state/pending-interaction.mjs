// Canonical unified inspection, gating, and per-viewer redaction helper for all
// pending player interactions (effect-engine `pendingKeywordChoice` + the 7
// pre-effect-engine side-channel pending states).

export const PENDING_INTERACTION_KINDS = Object.freeze([
  'keywordChoice',
  'rhysticCavePayment',
  'wardPayment',
  'discover',
  'cascade',
  'madness',
  'landcycling',
  'inspection',
])

function toKindSet(value) {
  if (!value) return null
  return value instanceof Set ? value : new Set(value)
}

function describeKeywordChoice(pending) {
  if (pending?.rhysticCavePayment) return 'Rhystic Cave payment choice'
  return 'keyword choice'
}

export function getPendingInteractions(turnState, seats = null, options = {}) {
  const {
    excludeKinds = null,
    onlyKinds = null,
    seatId = null,
    excludeSeatId = null,
    onlyKeywordCascade = false,
    onlyRulesInspection = false,
    includeSeatPendingRulesChoice = false,
    includePregame = false,
    includeProcedure = false,
    allowPredicate = null,
  } = options

  const excluded = toKindSet(excludeKinds)
  const included = toKindSet(onlyKinds)
  const results = []
  const seatList = Array.isArray(seats) ? seats : []
  const seenInspectionSeatIds = new Set()

  const push = (entry) => {
    if (excluded?.has(entry.kind)) return
    if (included && !included.has(entry.kind)) return
    if (Number.isSafeInteger(seatId) && entry.seatId !== seatId) return
    if (Number.isSafeInteger(excludeSeatId) && entry.seatId === excludeSeatId) return
    if (typeof allowPredicate === 'function' && allowPredicate(entry)) return
    results.push(entry)
  }

  if (turnState?.pendingKeywordChoice) {
    const pending = turnState.pendingKeywordChoice
    const isRhysticCave = Boolean(pending.rhysticCavePayment)
    push({
      kind: isRhysticCave ? 'rhysticCavePayment' : 'keywordChoice',
      seatId: Number.isSafeInteger(pending.chooserSeatId) ? pending.chooserSeatId : null,
      payload: pending,
      seat: null,
      label: describeKeywordChoice(pending),
      isRhysticCave,
    })
  }

  if (turnState?.pendingWardPayment) {
    const pending = turnState.pendingWardPayment
    push({
      kind: 'wardPayment',
      seatId: Number.isSafeInteger(pending.payerSeatId) ? pending.payerSeatId : null,
      payload: pending,
      seat: null,
      label: 'Ward payment choice',
    })
  }

  if (includeProcedure && turnState?.pendingProcedure) {
    const proc = turnState.pendingProcedure
    push({
      kind: 'procedure',
      seatId: Number.isSafeInteger(proc.controllerSeatId) ? proc.controllerSeatId : null,
      payload: proc,
      seat: null,
      label: proc.label ?? 'pending procedure',
    })
  }

  if (includePregame && (turnState?.pregameWindow || turnState?.pregameStatus?.active)) {
    const awaitingSeatId = turnState.pregameWindow
      ? (Number.isSafeInteger(turnState.pregameWindow.pendingStep?.seatId)
        ? turnState.pregameWindow.pendingStep.seatId
        : (Number.isSafeInteger(turnState.pregameWindow.awaitingSeatId) ? turnState.pregameWindow.awaitingSeatId : null))
      : (Number.isSafeInteger(turnState.pregameStatus?.awaitingSeatId) ? turnState.pregameStatus.awaitingSeatId : null)
    push({
      kind: 'pregame',
      seatId: awaitingSeatId,
      payload: turnState.pregameWindow ?? turnState.pregameStatus,
      seat: null,
      label: 'pregame window',
    })
  }

  if (Number.isSafeInteger(turnState?.pendingInspectionSeatId)) {
    const inspectionSeatId = turnState.pendingInspectionSeatId
    const matchingSeat = seatList.find((s) => s?.id === inspectionSeatId) ?? null
    seenInspectionSeatIds.add(inspectionSeatId)
    push({
      kind: 'inspection',
      seatId: inspectionSeatId,
      payload: matchingSeat?.pendingInspection ?? turnState.pendingInspectionSeatId,
      seat: matchingSeat,
      label: 'library choice',
      rulesInspection: true,
    })
  }

  for (const seat of seatList) {
    if (!seat) continue
    if (includeSeatPendingRulesChoice && seat.pendingRulesChoice) {
      const pending = seat.pendingRulesChoice
      const isRhysticCave = Boolean(pending.rhysticCavePayment)
      push({
        kind: isRhysticCave ? 'rhysticCavePayment' : 'keywordChoice',
        seatId: seat.id,
        payload: pending,
        seat,
        label: describeKeywordChoice(pending),
        isRhysticCave,
      })
    }
    if (seat.pendingDiscover) {
      push({
        kind: 'discover',
        seatId: seat.id,
        payload: seat.pendingDiscover,
        seat,
        label: 'Discover choice',
      })
    }
    if (seat.pendingCascade && (!onlyKeywordCascade || seat.pendingCascade.keywordCascade)) {
      push({
        kind: 'cascade',
        seatId: seat.id,
        payload: seat.pendingCascade,
        seat,
        label: 'Cascade choice',
        isKeywordCascade: Boolean(seat.pendingCascade.keywordCascade),
      })
    }
    if (seat.pendingMadness) {
      push({
        kind: 'madness',
        seatId: seat.id,
        payload: seat.pendingMadness,
        seat,
        label: 'Madness choice',
      })
    }
    if (seat.pendingLandcycling) {
      push({
        kind: 'landcycling',
        seatId: seat.id,
        payload: seat.pendingLandcycling,
        seat,
        label: 'typecycling choice',
      })
    }
    if (!onlyRulesInspection && seat.pendingInspection && !seenInspectionSeatIds.has(seat.id)) {
      push({
        kind: 'inspection',
        seatId: seat.id,
        payload: seat.pendingInspection,
        seat,
        label: 'library inspection',
        rulesInspection: false,
      })
    }
  }

  return results
}

export function getPendingInteraction(turnState, seats = null, options = {}) {
  return getPendingInteractions(turnState, seats, options)[0] ?? null
}

export function hasPendingInteraction(turnState, seats = null, options = {}) {
  return getPendingInteraction(turnState, seats, options) !== null
}

export function getPendingInteractionSeatId(turnState, seats = null, options = {}) {
  return getPendingInteraction(turnState, seats, options)?.seatId ?? null
}

export function formatPendingInteractionBlockError(interaction, actionPhrase = 'taking another action') {
  if (!interaction) return null
  switch (interaction.kind) {
    case 'rhysticCavePayment':
      return `Resolve the Rhystic Cave payment choice before ${actionPhrase}.`
    case 'wardPayment':
      return `Resolve the Ward payment choice before ${actionPhrase}.`
    case 'keywordChoice':
      return `Resolve the pending keyword choice before ${actionPhrase}.`
    case 'discover':
      return `Resolve the pending Discover choice before ${actionPhrase}.`
    case 'cascade':
      return `Resolve the pending Cascade choice before ${actionPhrase}.`
    case 'madness':
      return `Resolve the pending Madness choice before ${actionPhrase}.`
    case 'landcycling':
      return `Resolve the pending typecycling choice before ${actionPhrase}.`
    case 'inspection':
      return `Resolve the pending library choice before ${actionPhrase}.`
    default:
      return `Resolve the pending ${interaction.label ?? 'choice'} before ${actionPhrase}.`
  }
}

export function getBlockingPendingInteractionError(turnState, seats = null, actionPhrase = 'taking another action', options = {}) {
  const pending = getPendingInteraction(turnState, seats, options)
  return pending ? formatPendingInteractionBlockError(pending, actionPhrase) : null
}

export function redactPendingInteractionsForViewer(turnState, _viewerSeatId = null) {
  const publicTurnState = { ...turnState }
  delete publicTurnState.pendingKeywordChoice
  delete publicTurnState.pendingProcedure
  delete publicTurnState.pregameWindow
  if (turnState?.pregameWindow) {
    publicTurnState.pregameStatus = {
      active: true,
      phase: turnState.pregameWindow.phase,
      awaitingSeatId: Number.isSafeInteger(turnState.pregameWindow.pendingStep?.seatId)
        ? turnState.pregameWindow.pendingStep.seatId
        : null,
    }
  }
  return publicTurnState
}

function toInspectableCardSnapshot(card) {
  if (!card || typeof card !== 'object') return undefined
  const imageUrl = card.isTransformed && card.backImageUrl
    ? card.backImageUrl
    : (card.imageUrl ?? '/card-back.webp')
  return {
    id: typeof card.id === 'string' && card.id ? card.id : String(card.name ?? 'card'),
    name: typeof card.name === 'string' ? card.name : 'Card',
    type_line: typeof card.type_line === 'string' ? card.type_line : '',
    scryfall_uri: typeof card.scryfall_uri === 'string' ? card.scryfall_uri : '',
    imageUrl: typeof imageUrl === 'string' && imageUrl.length > 0 ? imageUrl : '/card-back.webp',
    ...(typeof card.backImageUrl === 'string' && card.backImageUrl ? { backImageUrl: card.backImageUrl } : {}),
    ...(card.isTransformed === true ? { isTransformed: true } : {}),
    ...(typeof card.mana_cost === 'string' ? { mana_cost: card.mana_cost } : {}),
    ...(Number.isFinite(card.cmc) ? { cmc: card.cmc } : {}),
    ...(typeof card.oracle_text === 'string' ? { oracle_text: card.oracle_text } : {}),
    ...(card.power !== undefined ? { power: String(card.power) } : {}),
    ...(card.toughness !== undefined ? { toughness: String(card.toughness) } : {}),
    ...(card.loyalty !== undefined ? { loyalty: String(card.loyalty) } : {}),
    ...(card.defense !== undefined ? { defense: String(card.defense) } : {}),
    ...(Array.isArray(card.keywords) ? { keywords: card.keywords } : {}),
    ...(Array.isArray(card.colors) ? { colors: card.colors } : {}),
    ...(Array.isArray(card.card_faces) ? { card_faces: card.card_faces } : {}),
    ...(Number.isSafeInteger(card.ownerSeatId) ? { ownerSeatId: card.ownerSeatId } : {}),
  }
}

export function redactSeatPendingInteractionsForViewer(seat, {
  canViewSeat,
  canActForSeat,
  turnState,
  seats,
  getCardSpellSummary,
  getPendingRulesChoiceForSeat,
}) {
  return {
    pendingDiscover: canViewSeat && seat.pendingDiscover
      ? {
        ...seat.pendingDiscover,
        card: {
          ...seat.pendingDiscover.card,
          ...(getCardSpellSummary(seat.pendingDiscover.card, seats, turnState, seat.id)
            ? { rulesSpell: getCardSpellSummary(seat.pendingDiscover.card, seats, turnState, seat.id) }
            : {}),
        },
      }
      : null,
    pendingCascade: canViewSeat && seat.pendingCascade
      ? {
        ...seat.pendingCascade,
        card: seat.pendingCascade.card
          ? {
            ...seat.pendingCascade.card,
            ...(getCardSpellSummary(seat.pendingCascade.card, seats, turnState, seat.id)
              ? { rulesSpell: getCardSpellSummary(seat.pendingCascade.card, seats, turnState, seat.id) }
              : {}),
          }
          : null,
      }
      : null,
    pendingMadness: canViewSeat && seat.pendingMadness
      ? {
        card: {
          ...seat.pendingMadness.card,
          ...(getCardSpellSummary(seat.pendingMadness.card, seats, turnState, seat.id)
            ? { rulesSpell: getCardSpellSummary(seat.pendingMadness.card, seats, turnState, seat.id) }
            : {}),
        },
      }
      : null,
    pendingInspection: canViewSeat && seat.pendingInspection
      ? {
        mode: seat.pendingInspection,
        serverDriven: true,
        cards: seat.mainDeck.slice(-Math.max(1, seat.pendingInspectionCount ?? 1))
          .reverse()
          .map((card) => ({
            id: card.id,
            cardName: card.name,
            imageUrl: card.imageUrl ?? '/card-back.webp',
            isLand: /\bLand\b/i.test(card.type_line ?? ''),
            isCreature: /\bCreature\b/i.test(card.type_line ?? ''),
            isBasicLand: /\bBasic\b/i.test(card.type_line ?? '')
              && /\bLand\b/i.test(card.type_line ?? ''),
            cardSnapshot: toInspectableCardSnapshot(card),
          })),
        placements: Array(Math.max(1, seat.pendingInspectionCount ?? 1)).fill(null),
        choiceOrder: [],
      }
      : null,
    pendingLandcycling: seat.pendingLandcycling
      ? {
        landType: seat.pendingLandcycling.landType,
        keyword: seat.pendingLandcycling.keyword ?? `${seat.pendingLandcycling.landType}cycling`,
        sourceCardName: seat.pendingLandcycling.sourceCardName,
        ...(seat.pendingLandcycling.choiceKind === 'behold' ? { choiceKind: 'behold' } : {}),
        ...(seat.pendingLandcycling.optionalSearch === true ? { optionalSearch: true } : {}),
        ...(seat.pendingLandcycling.destination
          ? { destination: seat.pendingLandcycling.destination }
          : {}),
        cards: canViewSeat
          ? seat.pendingLandcycling.candidateCardIds.flatMap((cardId) => {
            const card = seat.pendingLandcycling.choiceKind === 'behold'
              ? [...(seat.handCards ?? []), ...(seat.battlefieldCards ?? [])]
                .find((item) => item.id === cardId)
              : seat.mainDeck.find((item) => item.id === cardId)
            return card ? [{
              id: card.id,
              name: card.name,
              type_line: card.type_line,
              imageUrl: card.imageUrl ?? '/card-back.webp',
              cardSnapshot: toInspectableCardSnapshot(card),
            }] : []
          })
          : [],
      }
      : null,
    pendingRulesChoice: getPendingRulesChoiceForSeat(
      seat,
      turnState.pendingKeywordChoice,
      canActForSeat,
      seats,
    ),
  }
}
