import {
  cardHasRule,
  getCardHexproofFromQualities,
  getCardKeywordAbilitySummary,
  getCardRuleDefinition,
  getCardSpellSummary,
  hasCrystalSkullHistoricPermission,
} from './card-rules.mjs'
import { redactSeatPendingInteractionsForViewer } from './rules-state/pending-interaction.mjs'
import { isCreature, isSeatCommanderCard, withDerivationCache } from './rules-characteristics.mjs'
import {
  getPermanentTapPowerForAbility,
  isPermanentCantBeEquipped,
  isPermanentCantCrew,
} from './engine/equip-and-crew-statics.mjs'
import { attackedThisTurn } from '../shared/attacked-key.ts'
import { redactSecretChoiceForViewer } from './engine/domains/choices-and-players.mjs'
import {
  getRedactedFaceDownStackLabel,
  hideFaceDownCardIdentity,
} from './faces/face-down-identity.mjs'
import { exilePlaySeatIds, getZoneKeywordSummary, getZoneSpellSummary } from './rules-casting/client-cast.mjs'
import { getStaticLibraryTopView } from './rules-casting/cast-permissions.mjs'
import { getActingSeatForSocket, getSocketOwnedSeat, isSeatControlledBySocket, isSeatUnderPlayerControl } from './table/seat-session.mjs'
import { serializeConspiracyAgenda } from './rules-state/conspiracy-agenda.mjs'
import { getTriggeredManaColorChoices } from './rules-mana/triggered-mana.mjs'
import { getAllOwnedCards, getStickerSheet } from './engine/stickers.mjs'
import { getAttractionLights, isAttractionCard, wasAttractionVisitedThisTurn } from './engine/attractions.mjs'
import { hasPerSeatShroudBypass } from './engine/domains/combat-statics.mjs'
import {
  deriveCardCharacteristics,
  getBasicLandManaColor,
  getCyclingOffer,
  getLandManaAbilityOptionsForGame,
  getLandManaOptionsForGame,
} from './rules-engine.mjs'
import { summarizeAppliedContinuousEffects } from './view/continuous-effect-summary.mjs'
import {
  getSupportedLandManaAbilityOptions,
  getSupportedLandManaOptions,
  getSupportedLandRulesMetadata,
} from './view/land-ability-view.mjs'
import {
  canLookAtOpponentsFaceDownCreatures,
  canViewerSeeBattlefieldCardIdentity,
  canViewerSeeExileCardIdentity,
  canViewerSeeSeatPrivateZones,
  canViewerSeeStackItemIdentity,
  getPendingRulesChoiceForSeat,
  getPublicStackObject,
  getPublicTurnState,
  getSeatPlayPermissionView,
  getSeatSideboardView,
  shouldRevealFaceDownCreatureIdentityToSeat,
  shouldRevealLibraryTopCards,
} from './view/visibility-rules.mjs'

export {
  canLookAtOpponentsFaceDownCreatures,
  getPendingRulesChoiceForSeat,
  getPublicStackObject,
  getPublicTurnState,
  getSeatPlayPermissionView,
  getSeatSideboardView,
  getSupportedLandManaAbilityOptions,
  getSupportedLandManaOptions,
  getSupportedLandRulesMetadata,
  shouldRevealFaceDownCreatureIdentityToSeat,
  shouldRevealLibraryTopCards,
  summarizeAppliedContinuousEffects,
}

export function serializeSeatsUncached(seats, turnState, socketId, options = {}) {
  const revealAll = options?.revealAll === true
  const socketSeat = typeof socketId === 'string' && socketId.length > 0
    ? getSocketOwnedSeat(seats, socketId)
    : undefined
  const viewerSeatId = socketSeat?.id ?? null
  const canViewerSeeSeat = (seat) => revealAll || canViewerSeeSeatPrivateZones(seats, turnState, viewerSeatId, seat)
  const getOwnedSeat = () => getActingSeatForSocket(seats, turnState, socketId)
  const revealTopCards = shouldRevealLibraryTopCards(seats)
  const canActForSeat = (seat) => getOwnedSeat()?.id === seat.id
  // The top card of each library under player statics (SZ3).
  const staticLibraryTops = new Map(seats.map((seat) => [seat.id, getStaticLibraryTopView(seats, turnState, seat)]))
  return seats.map((seat) => {
    const canViewSeat = canViewerSeeSeat(seat)
    const seatPermissions = getSeatPlayPermissionView(seats, turnState, seat, { canViewHand: canViewSeat })
    return {
      id: seat.id,
      occupied: seat.resumeToken !== null,
      isAi: seat.isAi === true,
      aiDifficulty: seat.isAi === true ? (seat.aiConfig?.difficulty ?? null) : null,
      playerName: seat.playerName,
      playerId: seat.playerId ?? null,
      isMine: (seat.ownerSocketId === socketId
        && !isSeatUnderPlayerControl(seats, turnState, seat.id))
        || isSeatControlledBySocket(seats, turnState, socketId, seat.id),
      ...(canViewSeat
        ? {
          autoPassEnabled: seat.autoPassEnabled === true,
          priorityPassTarget: seat.priorityPassTarget ? { ...seat.priorityPassTarget } : null,
        }
        : {}),
      isEliminated: seat.isEliminated === true,
      speed: Number.isSafeInteger(seat.speed) ? seat.speed : 0,
      deckCount: seat.mainDeck.length,
      ...(seat.mainDeck.at(-1)
        && (revealTopCards || staticLibraryTops.get(seat.id).revealed
          || seat.temporalAperturePermission?.turnNumber === turnState.turnNumber
            && seat.temporalAperturePermission?.cardId === seat.mainDeck.at(-1)?.id
          || canViewSeat
          && (hasCrystalSkullHistoricPermission(seat) || staticLibraryTops.get(seat.id).lookedAt
            || seat.planetariumLookAtTopCardTurnNumber === turnState.turnNumber
            || seat.battlefieldCards.some((card) =>
              cardHasRule(card, 'topOfLibraryLook') === true)))
        && seat.mainDeck.at(-1)
        ? {
          libraryTopCard: {
            ...Object.fromEntries(Object.entries(seat.mainDeck.at(-1))
              .filter(([key]) => !['landRulesDefinition', 'landRulesDefinitions'].includes(key))),
            rulesSpell: getZoneSpellSummary(seat.mainDeck.at(-1), seats, turnState, seat, 'libraryTop'),
            ...(getZoneKeywordSummary(seat.mainDeck.at(-1), seats, turnState, seat, 'libraryTop')
              ? { rulesKeywordAbilities: getZoneKeywordSummary(seat.mainDeck.at(-1), seats, turnState, seat, 'libraryTop') } : {}),
          },
        }
        : {}),
      ...(canViewSeat
        && ((seat.planetariumTopCardPermission?.turnNumber === turnState.turnNumber
            && seat.planetariumTopCardPermission?.cardId === seat.mainDeck.at(-1)?.id
            && !/\bLand\b/i.test(seat.mainDeck.at(-1)?.type_line ?? ''))
          || seat.battlefieldCards.some((card) => attackedThisTurn(turnState, card)
            && cardHasRule(card, 'playTopCardFromLibraryIfAttackedThisTurn') === true)
          || (seat.temporalAperturePermission?.turnNumber === turnState.turnNumber
            && seat.temporalAperturePermission?.cardId === seat.mainDeck.at(-1)?.id)
          || staticLibraryTops.get(seat.id).playable)
        ? { canPlayTopCard: true }
        : {}),
      ...seatPermissions,
      lifeTotal: seat.lifeTotal,
      poisonCounters: Number.isSafeInteger(seat.poisonCounters) ? seat.poisonCounters : 0,
      energyCounters: Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0,
      ticketCounters: Number.isSafeInteger(seat.ticketCounters) ? seat.ticketCounters : 0,
      ...(Array.isArray(seat.stickerSheets) && seat.stickerSheets.length > 0
        ? {
          stickerSheets: seat.stickerSheets.map((sheetName) => {
            const sheet = getStickerSheet(sheetName)
            if (!sheet) return { name: sheetName, stickers: [] }
            const ownedCards = getAllOwnedCards(seats, seat.id)
            const placedById = new Map()
            for (const c of ownedCards) {
              const isInExile = seats.some((s) => (s.exileCards ?? []).some((ex) => ex.id === c.id))
              const controllerSeat = seats.find((s) => (s.battlefieldCards ?? []).some((bf) => bf.id === c.id)) ?? seat
              const canPeekStickerCard = isInExile
                ? canViewerSeeExileCardIdentity(seats, turnState, viewerSeatId, c)
                : canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, controllerSeat, c)
              for (const s of c.stickers ?? []) {
                if (typeof s?.id === 'string') {
                  placedById.set(s.id, {
                    cardId: c.id,
                    cardName: canPeekStickerCard ? c.name : (isInExile ? 'Face-down card' : 'Face-down creature'),
                  })
                }
              }
            }
            return {
              name: sheet.name,
              stickers: sheet.stickers.map((s) => {
                const placed = placedById.get(s.id)
                return {
                  id: s.id,
                  kind: s.kind,
                  text: s.text,
                  cost: s.cost,
                  ...(placed ? { placedOnCardId: placed.cardId, placedOnCardName: placed.cardName } : {}),
                }
              }),
            }
          }),
        }
        : {}),
      hasCityBlessing: seat.hasCityBlessing === true,
      ...(seat.hasEnduringStory === true ? { hasEnduringStory: true } : {}),
      handCount: seat.handCount,
      handCards: canViewSeat
        ? seat.handCards.map((card) => {
          const { landRulesDefinition, landRulesDefinitions, ...publicCard } = card
          const rulesSpell = getZoneSpellSummary(card, seats, turnState, seat, 'hand')
          const rulesKeywordAbilities = getZoneKeywordSummary(card, seats, turnState, seat, 'hand')
          const rulesCycling = getCyclingOffer(seats, turnState, seat, card)
          const basicLandManaColor = getBasicLandManaColor(card)
          const landManaOptions = getSupportedLandManaOptions(card, seats, turnState)
          const landManaAbilityOptions = getSupportedLandManaAbilityOptions(card, seats, turnState)
          const landRulesMetadata = getSupportedLandRulesMetadata(card, turnState, 'hand', seats)
          const derivedColors = turnState.rulesEnabled && seatPermissions.canDarksteelMonolithFreeCast === true
            ? deriveCardCharacteristics({ ...card, x: 0, y: 0 }, turnState.continuousEffects ?? [], seats, turnState).colors
            : undefined
          const circlingVulturesDiscardSpecialAction = cardHasRule(card, 'circlingVulturesDiscardSpecialAction', seats, turnState) === true
            || getCardRuleDefinition(card)?.circlingVulturesDiscardSpecialAction === true
          return {
            ...publicCard,
            ...(derivedColors ? { derivedColors } : {}),
            ...(circlingVulturesDiscardSpecialAction ? { circlingVulturesDiscardSpecialAction: true } : {}),
            ...(rulesSpell ? { rulesSpell } : {}),
            ...(rulesCycling ? { rulesCycling } : {}),
            ...(rulesKeywordAbilities ? { rulesKeywordAbilities } : {}),
            ...(basicLandManaColor ? { basicLandManaColor } : {}),
            ...(landManaOptions.length > 0 ? { landManaOptions } : {}),
            ...(landManaAbilityOptions.length > 0 ? { landManaAbilityOptions } : {}),
            ...landRulesMetadata,
          }
        })
        : [],
      graveyardCount: seat.graveyardCount,
      graveyardCards: seat.graveyardCards.map((card) => {
        const publicCard = redactSecretChoiceForViewer({ ...card }, viewerSeatId)
        const rulesSpell = getZoneSpellSummary(card, seats, turnState, seat, 'graveyard')
        const rulesKeywordAbilities = getCardKeywordAbilitySummary(card, seats, turnState)
        return {
          ...publicCard,
          ...(rulesSpell ? { rulesSpell } : {}),
          ...(rulesKeywordAbilities ? { rulesKeywordAbilities } : {}),
          ...getSupportedLandRulesMetadata(card, turnState, 'graveyard', seats),
        }
      }),
      exileCount: seat.exileCount + (seat.pendingDiscover ? 1 : 0)
        + (seat.pendingCascade?.exiledCount ?? 0) + (seat.pendingMadness ? 1 : 0),
      exileCards: [
        ...seat.exileCards.map((card) => {
          // RV44: a face-down exiled card is shown to the players who may look at it (406.3).
          if (!revealAll && !canViewerSeeExileCardIdentity(seats, turnState, viewerSeatId, card)) {
            return hideFaceDownCardIdentity(card, 'card')
          }
          const playSeatIds = exilePlaySeatIds(seats, turnState, card)
          const casterSeatId = card.landImpulsePermission?.controllerSeatId ?? playSeatIds[0]
          const rulesSpell = getZoneSpellSummary(card, seats, turnState, seats.find((caster) => caster.id === casterSeatId) ?? seat, 'exile')
          const rulesKeywordAbilities = getCardKeywordAbilitySummary(card, seats, turnState)
          return {
            ...redactSecretChoiceForViewer({ ...card }, viewerSeatId),
            ...(playSeatIds.length > 0 ? { exilePlaySeatIds: playSeatIds } : {}),
            ...(rulesSpell ? { rulesSpell } : {}),
            ...(rulesKeywordAbilities ? { rulesKeywordAbilities } : {}),
            ...getSupportedLandRulesMetadata(card, turnState, 'landImpulse', seats),
          }
        }),
        ...(seat.pendingDiscover ? [{
          ...seat.pendingDiscover.card,
          ...(getCardSpellSummary(seat.pendingDiscover.card, seats, turnState, seat.id)
            ? { rulesSpell: getCardSpellSummary(seat.pendingDiscover.card, seats, turnState, seat.id) }
            : {}),
        }] : []),
        ...(seat.pendingCascade ? [...seat.pendingCascade.exiledCards, ...(seat.pendingCascade.card ? [seat.pendingCascade.card] : [])] : []),
        ...(seat.pendingMadness ? [seat.pendingMadness.card] : []),
      ],
      ...(() => {
        const view = getSeatSideboardView(seat, canViewSeat)
        return {
          sideboard: view.sideboard,
          sideboardCount: view.sideboardCount,
          sideboardCards: canViewSeat
            ? view.sideboardCards.map((card) => ({
              ...card,
              ...(getZoneSpellSummary(card, seats, turnState, seat, 'sideboard')
                ? { rulesSpell: getZoneSpellSummary(card, seats, turnState, seat, 'sideboard') }
                : {}),
              ...getSupportedLandRulesMetadata(card, turnState, 'sideboard', seats),
            }))
            : [],
        }
      })(),
      fetchableBasicLands: canViewSeat ? seat.fetchableBasicLands : [],
      ...redactSeatPendingInteractionsForViewer(seat, {
        canViewSeat,
        canActForSeat,
        turnState,
        seats,
        getCardSpellSummary,
        getPendingRulesChoiceForSeat: (targetSeat, pendingChoice, canAct, allSeats) =>
          getPendingRulesChoiceForSeat(targetSeat, pendingChoice, canAct, allSeats, turnState),
      }),
      ...(seat.openingHandLockedIn === true ? { openingHandLockedIn: true } : {}),
      attractionPile: [],
      attractionPileCount: Array.isArray(seat.attractionPile) ? seat.attractionPile.length : 0,
      ...(Array.isArray(seat.junkyardCards) && seat.junkyardCards.length > 0 ? { junkyardCards: seat.junkyardCards } : {}),
      ...(seat.lastAttractionRoll ? { lastAttractionRoll: seat.lastAttractionRoll } : {}),
      contraptionPile: [],
      contraptionPileCount: Array.isArray(seat.contraptionPile) ? seat.contraptionPile.length : 0,
      ...(Array.isArray(seat.scrapyardCards) && seat.scrapyardCards.length > 0 ? { scrapyardCards: seat.scrapyardCards } : {}),
      ...(Number.isSafeInteger(seat.crankSprocket) ? { crankSprocket: seat.crankSprocket } : {}),
      commanderCard: seat.commanderCard
        ? {
          ...seat.commanderCard,
          ...(getZoneSpellSummary(seat.commanderCard, seats, turnState, seat, 'commander')
            ? { rulesSpell: getZoneSpellSummary(seat.commanderCard, seats, turnState, seat, 'commander') }
            : {}),
          ...((rulesKeywordAbilities) => (rulesKeywordAbilities ? { rulesKeywordAbilities } : {}))(
            getCardKeywordAbilitySummary(seat.commanderCard, seats, turnState),
          ),
        }
        : null,
      partnerCommanderCard: seat.partnerCommanderCard
        ? {
          ...seat.partnerCommanderCard,
          ...(getZoneSpellSummary(seat.partnerCommanderCard, seats, turnState, seat, 'commander')
            ? { rulesSpell: getZoneSpellSummary(seat.partnerCommanderCard, seats, turnState, seat, 'commander') }
            : {}),
          ...((rulesKeywordAbilities) => (rulesKeywordAbilities ? { rulesKeywordAbilities } : {}))(
            getCardKeywordAbilitySummary(seat.partnerCommanderCard, seats, turnState),
          ),
        }
        : null,
      companionCard: seat.companionCard
        ? {
          ...seat.companionCard,
          ...((rulesKeywordAbilities) => (rulesKeywordAbilities ? { rulesKeywordAbilities } : {}))(
            getCardKeywordAbilitySummary(seat.companionCard, seats, turnState),
          ),
        }
        : null,
      companionHasBeenCast: seat.companionHasBeenCast === true,
      commanderCount: seat.commanderCount,
      partnerCount: seat.partnerCount,
      manaCounters: seat.manaCounters,
      ...(seat.restrictedManaCounters ? { restrictedManaCounters: seat.restrictedManaCounters } : {}),
      ...(seat.snowManaCounters ? { snowManaCounters: seat.snowManaCounters } : {}),
      commanderDamage: seat.commanderDamage ?? {},
      battlefieldCards: seat.battlefieldCards.map((card) => {
        const publicCard = redactSecretChoiceForViewer({ ...card }, viewerSeatId)
        if (isAttractionCard(card)) {
          publicCard.attractionLights = getAttractionLights(card)
          publicCard.visitedThisTurn = wasAttractionVisitedThisTurn(turnState, card.id)
        }
        delete publicCard.landRulesDefinition
        delete publicCard.landRulesDefinitions
        delete publicCard.awakenedLandOriginal
        delete publicCard.phasedOutWithCardId
        delete publicCard.conspiracyAgenda
        const conspiracyAgenda = serializeConspiracyAgenda(
          card.conspiracyAgenda,
          card,
          canViewSeat,
        )
        if (card.isFlipped) {
          const isRulesFaceDown = card.isMorphedFaceDown === true
            || card.isDisguisedFaceDown === true
            || card.isCloakedFaceDown === true
            || card.isManifestedFaceDown === true
            || card.isIllusionaryMaskFaceDown === true
            || card.isArtifactCreature55FaceDown === true
          const appliedEffects = []
          const characteristics = turnState.rulesEnabled && isRulesFaceDown
            ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState, { collectAppliedEffects: appliedEffects })
            : null
          const activeEffects = characteristics
            ? summarizeAppliedContinuousEffects(appliedEffects, seats)
            : []
          const hiddenCard = hideFaceDownCardIdentity(card)
          const shroudBypassedForFaceDown = Number.isSafeInteger(viewerSeatId)
            && hasPerSeatShroudBypass(turnState, card, viewerSeatId)
          const derivedFaceDownFields = characteristics
            ? {
              type_line: characteristics.typeLine,
              keywords: characteristics.keywords,
              colors: characteristics.colors,
              ...(typeof characteristics.power === 'number' && Number.isFinite(characteristics.power)
                ? { derivedPower: characteristics.power }
                : {}),
              ...(typeof characteristics.toughness === 'number' && Number.isFinite(characteristics.toughness)
                ? { derivedToughness: characteristics.toughness }
                : {}),
              ...(characteristics.abilitiesRemoved === true ? { abilitiesRemoved: true } : {}),
              ...(characteristics.cantBeTargeted === true ? { cantBeTargeted: true } : {}),
              ...(shroudBypassedForFaceDown ? { shroudBypassedForViewer: true } : {}),
              ...(Array.isArray(characteristics.protections) && characteristics.protections.length > 0
                ? { protections: characteristics.protections }
                : {}),
              ...(Number.isSafeInteger(characteristics.protectionFromManaValueAtMost)
                ? { protectionFromManaValueAtMost: characteristics.protectionFromManaValueAtMost }
                : {}),
              ...(characteristics.hexproofFromRemoved !== true && Array.isArray(characteristics.hexproofFrom) && characteristics.hexproofFrom.length > 0
                ? { hexproofFrom: [...new Set(characteristics.hexproofFrom)] }
                : {}),
              ...(Array.isArray(characteristics.cantBeTargetedBy) && characteristics.cantBeTargetedBy.length > 0
                ? { cantBeTargetedBy: characteristics.cantBeTargetedBy }
                : {}),
              ...(activeEffects.length > 0 ? { activeEffects } : {}),
            }
            : (shroudBypassedForFaceDown ? { shroudBypassedForViewer: true } : {})
          const canPeekFaceDown = revealAll || canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, card)
          if (canPeekFaceDown) {
            return {
              ...hiddenCard,
              ...derivedFaceDownFields,
              name: 'Face-down creature',
              faceDownIdentityVisible: true,
              ...(typeof card.name === 'string' ? { peekName: card.name } : {}),
              ...(typeof card.imageUrl === 'string' ? { peekImageUrl: card.imageUrl } : {}),
              ...(typeof card.oracle_text === 'string' ? { peekOracleText: card.oracle_text } : {}),
              ...(typeof card.mana_cost === 'string' ? { peekManaCost: card.mana_cost } : {}),
              ...(typeof card.type_line === 'string' ? { peekTypeLine: card.type_line } : {}),
              ...(card.turnFaceUpCost !== undefined ? { turnFaceUpCost: card.turnFaceUpCost } : {}),
              ...(conspiracyAgenda ? { conspiracyAgenda } : {}),
              ...(canViewSeat && (card.isMorphedFaceDown
                || card.isDisguisedFaceDown || card.isCloakedFaceDown || card.isManifestedFaceDown)
                ? { rulesKeywordAbilities: getCardKeywordAbilitySummary(card, seats, turnState) ?? undefined }
                : {}),
            }
          }
          return {
            ...hiddenCard,
            ...derivedFaceDownFields,
            ...(conspiracyAgenda ? { conspiracyAgenda } : {}),
          }
        }
        const basicLandManaColor = getBasicLandManaColor(card)
        // RV46: what tapping it offers, with the land mana replacements ("it produces {B} instead of any other type").
        const landManaOptions = getSupportedLandManaOptions(card, seats, turnState, turnState.rulesEnabled ? getLandManaOptionsForGame : undefined)
        const landManaAbilityOptions = getSupportedLandManaAbilityOptions(card, seats, turnState,
          turnState.rulesEnabled ? getLandManaAbilityOptionsForGame : undefined)
        const landRulesMetadata = getSupportedLandRulesMetadata(card, turnState, 'battlefield', seats)
        // PB1A: "add mana of any color" triggered on tapping this permanent; the client asks for the colors.
        const triggeredManaColorChoices = turnState.rulesEnabled ? getTriggeredManaColorChoices(card, seats, turnState, landManaAbilityOptions) : []
        const appliedEffects = []
        const characteristics = turnState.rulesEnabled
          ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState, { collectAppliedEffects: appliedEffects })
          : null
        const activeEffects = characteristics
          ? summarizeAppliedContinuousEffects(appliedEffects, seats)
          : []
        const keywordAbilities = getCardKeywordAbilitySummary(card, seats, turnState)
        const isCommander = seats.some((ownerSeat) => isSeatCommanderCard(ownerSeat, card))
        const isCreaturePerm = characteristics ? isCreature(card, characteristics) : false
        const crewPower = isCreaturePerm
          ? getPermanentTapPowerForAbility(card, characteristics, 'crew', getCardRuleDefinition)
          : null
        const saddlePower = isCreaturePerm
          ? getPermanentTapPowerForAbility(card, characteristics, 'saddle', getCardRuleDefinition)
          : null
        return {
          ...publicCard,
          ...(isCommander ? { isCommander: true } : {}),
          ...(conspiracyAgenda ? { conspiracyAgenda } : {}),
          ...(keywordAbilities
            ? { rulesKeywordAbilities: keywordAbilities }
            : {}),
          ...(characteristics
            ? {
              printedTypeLine: card.type_line,
              ...(Array.isArray(card.keywords) ? { printedKeywords: card.keywords } : {}),
              type_line: characteristics.typeLine,
              keywords: characteristics.keywords,
              colors: characteristics.colors,
              ...(typeof characteristics.power === 'number' && Number.isFinite(characteristics.power)
                ? { derivedPower: characteristics.power }
                : {}),
              ...(typeof characteristics.toughness === 'number' && Number.isFinite(characteristics.toughness)
                ? { derivedToughness: characteristics.toughness }
                : {}),
              ...(typeof crewPower === 'number' && crewPower !== characteristics.power
                ? { derivedCrewPower: crewPower }
                : {}),
              ...(typeof saddlePower === 'number' && saddlePower !== characteristics.power
                ? { derivedSaddlePower: saddlePower }
                : {}),
              ...(characteristics.abilitiesRemoved === true ? { abilitiesRemoved: true } : {}),
              ...(characteristics.cantBeTargeted === true ? { cantBeTargeted: true } : {}),
              ...(Number.isSafeInteger(viewerSeatId) && hasPerSeatShroudBypass(turnState, card, viewerSeatId)
                ? { shroudBypassedForViewer: true }
                : {}),
              ...(Array.isArray(characteristics.protections) && characteristics.protections.length > 0
                ? { protections: characteristics.protections }
                : {}),
              ...(Number.isSafeInteger(characteristics.protectionFromManaValueAtMost)
                ? { protectionFromManaValueAtMost: characteristics.protectionFromManaValueAtMost }
                : {}),
              ...((() => {
                if (characteristics.hexproofFromRemoved === true) return {}
                const qualities = [
                  ...new Set([
                    ...getCardHexproofFromQualities(card),
                    ...(Array.isArray(characteristics.hexproofFrom) ? characteristics.hexproofFrom : []),
                  ]),
                ]
                return qualities.length > 0 ? { hexproofFrom: qualities } : {}
              })()),
              ...(Array.isArray(characteristics.cantBeTargetedBy) && characteristics.cantBeTargetedBy.length > 0
                ? { cantBeTargetedBy: characteristics.cantBeTargetedBy }
                : {}),
              ...(isPermanentCantBeEquipped(characteristics) ? { cantBeEquipped: true } : {}),
              ...(isPermanentCantCrew(characteristics) ? { cantCrew: true } : {}),
              ...(activeEffects.length > 0 ? { activeEffects } : {}),
            }
            : {}),
          ...(basicLandManaColor ? { basicLandManaColor } : {}),
          ...(landManaOptions.length > 0 ? { landManaOptions } : {}),
          ...(landManaAbilityOptions.length > 0 ? { landManaAbilityOptions } : {}),
          ...(triggeredManaColorChoices.length > 0 ? { triggeredManaColorChoices } : {}),
          ...landRulesMetadata,
        }
      }),
      phasedOutCards: seats.flatMap((groupOwner) =>
        (groupOwner.phasedOutPermanentGroups ?? []).flatMap((group) =>
          (group.cards ?? []).filter((entry) => entry.controllerSeatId === seat.id)
            .map((entry) => {
              const card = redactSecretChoiceForViewer({ ...entry.card }, viewerSeatId)
              delete card.awakenedLandOriginal
              delete card.conspiracyAgenda
              return card.isFlipped === true && !revealAll ? hideFaceDownCardIdentity(card) : card
            }))),
    }
  })
}

export function serializeSeats(seats, turnState, socketId, withLocalImages = (value) => value, options = {}) {
  return withLocalImages(withDerivationCache(seats, turnState, () => serializeSeatsUncached(seats, turnState, socketId, options)))
}

export function serializeTurnStateForSocket(seats, turnState, socketId, withLocalImages = (value) => value, options = {}) {
  const revealAll = options?.revealAll === true
  const socketSeat = typeof socketId === 'string' && socketId.length > 0
    ? getSocketOwnedSeat(seats, socketId)
    : undefined
  const viewerSeatId = socketSeat?.id ?? null
  const publicTurnState = getPublicTurnState(turnState, viewerSeatId, seats)
  return withLocalImages({
    ...publicTurnState,
    stack: (turnState.stack ?? []).map(getPublicStackObject).map((item) => {
      const cardSnapshot = item.cardSnapshot
      let publicItem = item
      const controllerSeat = seats.find((seat) => seat.id === item.controllerSeatId)
      if (!revealAll && !canViewerSeeStackItemIdentity(seats, turnState, viewerSeatId, item)) {
        publicItem = {
          ...item,
          label: getRedactedFaceDownStackLabel(item),
          ...(cardSnapshot ? { cardSnapshot: hideFaceDownCardIdentity(cardSnapshot) } : {}),
        }
      } else if (cardSnapshot && typeof cardSnapshot === 'object' && cardSnapshot.secretChoice) {
        publicItem = {
          ...item,
          cardSnapshot: redactSecretChoiceForViewer({ ...cardSnapshot }, viewerSeatId),
        }
      }
      if (canViewerSeeSeatPrivateZones(seats, turnState, viewerSeatId, controllerSeat)
        || !item.instructions?.some((instruction) =>
          instruction.type === 'manifestDread'
          && typeof instruction.selectedCardId === 'string')) return publicItem
      return {
        ...publicItem,
        instructions: publicItem.instructions?.map((instruction) => {
          if (instruction.type !== 'manifestDread'
            || typeof instruction.selectedCardId !== 'string') return instruction
          const publicInstruction = { ...instruction }
          delete publicInstruction.selectedCardId
          return publicInstruction
        }),
      }
    }),
  })
}
