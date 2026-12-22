// Live board legality evaluator for `castOffer` decisions (used to set
// `canDeclineMustCast` on projected decisions and validate `mustCast: true`
// declines in `parseAnswer`).

import {
  cardHasRule,
  getCardAdventureSpellDefinition,
  getCardSpell,
  getPlayerStatics,
} from '../card-rules.mjs'
import { activeRuleList, normalizeSpell } from './card-definition.mjs'
import { countSpellsCastThisTurn } from './cast-history.mjs'
import { hasSplitSecondOnStack } from './domains/casting-and-spells.mjs'
import {
  getNullChamberBlockError,
  getSanctumPrelateBlockError,
  isCorneredMarketProhibited,
  isSenTripletsLockedPlayer,
} from './domains/choices-and-players.mjs'
import { getAngelicArbiterCastError } from './domains/combat-and-damage-shields.mjs'
import {
  checkLaviniaCastingRestriction,
  checkManaMazeCastingRestriction,
  withBiotransferenceTypeLine,
} from './domains/cost-and-static-modifiers.mjs'
import { getCastLimitRestOfTurnError, getP64bCastRestrictionError } from './domains/mana-rules.mjs'
import { withAddedPermanentSpellTypes } from './domains/multiface-and-rooms.mjs'
import {
  hasCircuCastProhibition,
  isCastOnlyDuringDeclareBlockersBlocked,
} from './domains/trigger-and-counter-statics.mjs'
import {
  isBlockedFromOwnGraveyardByShamansTrance,
  isCardLockedByFirestormPhoenix,
} from './domains/zone-and-target-rules.mjs'
import { hasCantPlayLandsOrCastFromHand, isAbeyanceLocked } from './domains/zone-statics-and-locks.mjs'
import { cardTypesIn, matchesObject } from './filters.mjs'
import { getSeatSideboardCards } from './sideboard.mjs'
import { transformedFaceSpell } from '../faces/face-transitions.mjs'
import { isModalPermanentBack, modalBackView } from '../faces/modal-faces.mjs'
import { manaValueOf } from '../faces/spell-faces.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  hasLostAllAbilities,
} from '../rules-characteristics.mjs'
import { findPlayerEffects, playerEffectForbidsSpell } from '../rules-state/player-effects.mjs'
import { sourceWithAnnouncedX } from '../rules-targeting.mjs'
import { computeTaxesAndCheckCosts } from './cast-offer-costs.mjs'
import {
  collectRequiredTargetSlots,
  hasDistinctTargetAssignment,
  hasPayableTargetAssignment,
  hasTargetDependentCostModifiers,
  instructionsDeclaredTargets,
  legacyTargetKindToDeclaration,
} from './cast-offer-targets.mjs'

const OFFER_ZONE_FIELDS = {
  hand: 'handCards',
  graveyard: 'graveyardCards',
  exile: 'exileCards',
  library: 'mainDeck',
}

function findOfferCardInZone(seats, option) {
  if (option.copy === true) return { found: true, card: option.spellCard }
  if (!option.zone) return { found: true, card: option.spellCard }
  const owner = seats.find((item) => item.id === option.seatId)
  if (!owner) return { found: false, card: null }
  if (option.zone === 'command') {
    const cmd = owner.commanderCard?.id === option.id ? owner.commanderCard
      : owner.partnerCommanderCard?.id === option.id ? owner.partnerCommanderCard : null
    return cmd ? { found: true, card: cmd } : { found: false, card: null }
  }
  if (option.zone === 'sideboard') {
    const card = getSeatSideboardCards(owner).find((item) => item.id === option.id)
    return card ? { found: true, card } : { found: false, card: null }
  }
  const field = OFFER_ZONE_FIELDS[option.zone]
  if (!field) return { found: true, card: option.spellCard }
  const card = (owner[field] ?? []).find((item) => item.id === option.id)
  return card ? { found: true, card } : { found: false, card: null }
}

function collectCandidateFaces(card, option) {
  const faces = []
  const seen = new Set()
  const pushFace = (definition, meta = {}) => {
    if (!definition) return
    const normalized = normalizeSpell(definition)
    if (!normalized || !['instant', 'sorcery'].includes(normalized.speed)) return
    const key = `${meta.kind ?? 'front'}:${meta.splitIndex ?? ''}`
    if (seen.has(key)) return
    seen.add(key)
    faces.push({ definition: normalized, ...meta })
  }

  if (option.transformed === true) {
    const transformed = transformedFaceSpell(card)
    if (transformed) pushFace(transformed, { kind: 'transformed', castTransformedFace: true, face: card.card_faces?.[1] ?? null })
  } else {
    const front = getCardSpell(card)
    if (front) {
      pushFace(front, {
        kind: 'front',
        face: front.face?.split === true ? card.card_faces?.[front.face.splitIndex] : card.card_faces?.[0] ?? null,
      })
    }
    if (Array.isArray(card.card_faces) && card.card_faces.length >= 2) {
      const adv = getCardAdventureSpellDefinition(card)
      if (adv) {
        pushFace(adv, { kind: 'adventure', adventureFace: card.card_faces[1] })
      }
      if (card.layout === 'split' || card.layout === 'room') {
        for (let idx = 0; idx < card.card_faces.length; idx += 1) {
          const faceCard = { ...card, ...card.card_faces[idx], card_faces: card.card_faces }
          const splitDef = getCardSpell(faceCard)
          if (splitDef) pushFace(splitDef, { kind: card.layout, splitIndex: idx, face: card.card_faces[idx] })
        }
      }
      if (card.layout === 'modal_dfc' && !isModalPermanentBack(card)) {
        const backView = modalBackView(card)
        const backDef = backView ? getCardSpell(backView) : null
        if (backDef) pushFace(backDef, { kind: 'modalBack', modalBackFace: true, face: card.card_faces[1] })
      }
    }
  }

  if (faces.length === 0 && option.spellCard?.rulesSpell) {
    faces.push({ definition: null, syntheticSummary: option.spellCard.rulesSpell, kind: 'synthetic' })
  }
  return faces
}

function canLegallyCastFace(seats, turnState, seat, card, option, faceInfo, castingStatics, castZone) {
  const { definition, syntheticSummary, adventureFace, modalBackFace, face } = faceInfo
  const frontTypeLine = adventureFace?.type_line ?? face?.type_line ?? card.type_line ?? ''
  const baseCastCmc = adventureFace && Number.isFinite(definition?.face?.adventureManaValue)
    ? definition.face.adventureManaValue
    : modalBackFace || (definition?.face?.split === true || definition?.face?.room === true)
      ? manaValueOf(face?.mana_cost)
      : Number.isFinite(face?.cmc) ? face.cmc
      : Number.isFinite(card.cmc) ? card.cmc : 0

  if (Array.isArray(option.castTypes)
    && !cardTypesIn(frontTypeLine).some((type) => option.castTypes.includes(type))) {
    return false
  }

  const rawCastSpellView = {
    ...card,
    cmc: baseCastCmc,
    ...(frontTypeLine ? { type_line: frontTypeLine } : {}),
  }
  const castSpellViewBase = castingStatics.permanentSpellsAddTypes?.length > 0 && !adventureFace
    ? withAddedPermanentSpellTypes(rawCastSpellView, castingStatics.permanentSpellsAddTypes)
    : rawCastSpellView
  const bioCastTypeLine = !adventureFace
    ? withBiotransferenceTypeLine(castSpellViewBase.type_line, seat.id, seats, turnState, cardHasRule, hasLostAllAbilities)
    : castSpellViewBase.type_line
  const castSpellView = bioCastTypeLine !== castSpellViewBase.type_line
    ? { ...castSpellViewBase, type_line: bioCastTypeLine }
    : castSpellViewBase

  if (Number.isSafeInteger(option.castMaxManaValue) && castSpellView.cmc > option.castMaxManaValue) return false
  if (Number.isSafeInteger(option.castMinManaValue) && castSpellView.cmc < option.castMinManaValue) return false

  const typeHead = (castSpellView.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  const isCreatureSpell = /\bCreature\b/i.test(typeHead)

  if (/\b(?:Instant|Sorcery)\b/i.test(typeHead) && isAbeyanceLocked(turnState, seat.id)) return false

  if (castingStatics.noncreatureSpellsEachTurnLimit !== null
    && !isCreatureSpell
    && (turnState.noncreatureSpellCastCountsBySeatThisTurn?.[seat.id] ?? 0) >= castingStatics.noncreatureSpellsEachTurnLimit) {
    return false
  }

  if (castingStatics.kindSpellLimits?.some(({ cards, limit, controllerSeatId, sourceCardId }) => {
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } }
    return matchesObject(ctx, castSpellView, seat, cards)
      && countSpellsCastThisTurn(ctx, { players: { seat: seat.id }, where: cards }) >= limit
  })) return false

  if (castingStatics.cantCastFilters?.some(({ filter, controllerSeatId, sourceCardId }) =>
    matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId, sourceCardId } },
      castSpellView, seat, filter))) {
    return false
  }

  if (castingStatics.cantCastSharedTypeWithTopOfLibrary === true) {
    const spellTypes = cardTypesIn(castSpellView.type_line ?? '')
    const sharedTop = seats.some((other) => {
      if (other.isEliminated) return false
      const topCard = other.mainDeck?.at(-1)
      if (!topCard) return false
      const topTypes = cardTypesIn(topCard.type_line ?? topCard.typeLine ?? '')
      return spellTypes.some((t) => topTypes.includes(t))
    })
    if (sharedTop) return false
  }

  if (findPlayerEffects(turnState, 'cantCastSpells', seat.id).some((effect) =>
    playerEffectForbidsSpell(effect, (filter) => matchesObject({
      seats,
      turnState,
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: effect.controllerSeatId ?? seat.id, sourceCardId: effect.sourceCardId },
    }, castSpellView, seat, filter)))) {
    return false
  }

  if (getP64bCastRestrictionError(turnState, seat.id, card, 'effect', castSpellView)) return false
  if (checkLaviniaCastingRestriction(seats, turnState, seat.id, castSpellView.type_line, castSpellView.cmc, cardHasRule, hasLostAllAbilities)) return false
  if (getSanctumPrelateBlockError(castSpellView.type_line, castSpellView.cmc, seats, turnState, cardHasRule, hasLostAllAbilities)) return false
  const castColorsForMaze = deriveCardCharacteristics(castSpellView, turnState.continuousEffects ?? [], seats, turnState)?.colors ?? castSpellView.colors ?? []
  if (checkManaMazeCastingRestriction(seats, turnState, castColorsForMaze, cardHasRule, hasLostAllAbilities)) return false

  if (definition?.traits) {
    if (definition.traits.castOnlyCombatBeforeBlockers === true
      && !['beginningOfCombat', 'declareAttackers'].includes(turnState.step)) return false
    if (isCastOnlyDuringDeclareBlockersBlocked(turnState, definition.traits)) return false
    if (definition.traits.castOnlyDuringCombat === true
      && !['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step)) return false
    if (definition.traits.castOnlyDuringYourDeclareAttackers === true
      && (turnState.step !== 'declareAttackers' || turnState.activeSeatId !== seat.id)) return false
    if (definition.traits.castCondition
      && !evaluateSourceCondition(definition.traits.castCondition, seats, turnState, seat.id, card.id)) return false
  }

  const targetingCard = sourceWithAnnouncedX(castSpellView, 0)
  const targetDependentCostActive = hasTargetDependentCostModifiers(seats, turnState)
  const checkDeclsAndCosts = (declarations, extraModeCost = null) => {
    const requiredSlots = collectRequiredTargetSlots(seats, turnState, declarations, seat.id, targetingCard)
    if (requiredSlots === null) return false
    if (requiredSlots.length === 0) {
      return computeTaxesAndCheckCosts(seats, turnState, seat, castSpellView, option, faceInfo, castingStatics, castZone, extraModeCost, {})
    }
    if (!targetDependentCostActive) {
      return hasDistinctTargetAssignment(requiredSlots)
        && computeTaxesAndCheckCosts(seats, turnState, seat, castSpellView, option, faceInfo, castingStatics, castZone, extraModeCost, {})
    }
    return hasPayableTargetAssignment(requiredSlots, (chosenTargets) =>
      computeTaxesAndCheckCosts(seats, turnState, seat, castSpellView, option, faceInfo, castingStatics, castZone, extraModeCost, chosenTargets))
  }

  const modes = definition?.modes ?? syntheticSummary?.modes
  if (Array.isArray(modes) && modes.length > 0) {
    const minModes = Number.isSafeInteger(definition?.modeCount?.min)
      ? definition.modeCount.min
      : (Number.isSafeInteger(syntheticSummary?.modeCount?.min) ? syntheticSummary.modeCount.min : 1)
    const canRepeat = definition?.modeCount?.repeat === true || definition?.allowRepeatModes === true
    let playableModeCount = 0
    for (const mode of modes) {
      let modeDecls = []
      if (mode?.targetKind) {
        const legacyDecl = legacyTargetKindToDeclaration(mode.targetKind)
        if (legacyDecl) modeDecls = [legacyDecl]
      } else if (Array.isArray(mode?.instructions)) {
        modeDecls = instructionsDeclaredTargets(mode.instructions)
      }
      const modeCost = mode?.cost && typeof mode.cost === 'object' ? mode.cost : null
      if (!checkDeclsAndCosts(modeDecls, modeCost)) continue
      playableModeCount += 1
    }
    return canRepeat ? playableModeCount >= 1 : playableModeCount >= minModes
  }

  let spellDecls = []
  if (definition) {
    const legacyTargetKind = definition.target?.kind
    if (legacyTargetKind) {
      const legacyDecl = legacyTargetKindToDeclaration(legacyTargetKind)
      if (legacyDecl) spellDecls = [legacyDecl]
    } else {
      spellDecls = instructionsDeclaredTargets(definition.effect)
    }
  } else if (syntheticSummary?.targetKind) {
    const legacyDecl = legacyTargetKindToDeclaration(syntheticSummary.targetKind)
    if (legacyDecl) spellDecls = [legacyDecl]
  }

  return checkDeclsAndCosts(spellDecls)
}

export function canLegallyCastOfferOption(seats, turnState, chooserSeatId, option, _decision = null) {
  if (!Array.isArray(seats) || !turnState || !Number.isSafeInteger(chooserSeatId) || !option) return false
  if (turnState.rulesEnabled === false || turnState.gameOver === true) return false

  const seat = seats.find((candidate) => candidate.id === chooserSeatId && !candidate.isEliminated)
  if (!seat) return false

  if (turnState.epicLockedSeatIds?.includes(chooserSeatId)) return false
  if (hasSplitSecondOnStack(seats, turnState)) return false
  if (findPlayerEffects(turnState, 'cantCastSpells', chooserSeatId).some((effect) => effect.spells === undefined)) return false
  if (getAngelicArbiterCastError(seats, turnState, chooserSeatId, cardHasRule, hasLostAllAbilities)) return false
  if (isSenTripletsLockedPlayer(chooserSeatId, turnState)) return false
  if (getCastLimitRestOfTurnError(turnState, chooserSeatId)) return false

  const located = findOfferCardInZone(seats, option)
  if (!located.found || !located.card) return false
  const card = located.card

  const castZone = option.copy === true ? 'copy' : option.zone
  if (castZone === 'hand' && seat.memoryVesselRestriction) return false
  if (castZone === 'hand' && hasCantPlayLandsOrCastFromHand(seats, turnState, chooserSeatId, { cardHasRule, hasLostAllAbilities })) return false

  const fromGraveyardZone = castZone === 'graveyard'
  const fromLibraryZone = castZone === 'library'
  const fromExileZone = castZone === 'exile'
  const fromCommandZone = castZone === 'command'

  const battlefieldCards = seats.flatMap((owner) => owner.battlefieldCards ?? [])
  if ((fromGraveyardZone || fromLibraryZone)
    && battlefieldCards.some((permanent) =>
      cardHasRule(permanent, 'prohibitsCastingFromGraveyardsAndLibraries', seats, turnState) === true)) {
    return false
  }

  const cardTypeHeadForZoneLock = (card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  const isCreatureSpellForZoneLock = /\bCreature\b/i.test(cardTypeHeadForZoneLock)
  const zoneCastBlocker = seats.flatMap((owner) => (owner.battlefieldCards ?? []).map((permanent) => ({ owner, permanent })))
    .find(({ owner, permanent }) => activeRuleList(seats, turnState, permanent, 'cantCastFromZones').some((rule) =>
      (rule.opponentsOnly !== true || owner.id !== chooserSeatId)
      && (rule.noncreatureOnly !== true || !isCreatureSpellForZoneLock)
      && (fromGraveyardZone && rule.zones.includes('graveyard')
        || fromExileZone && rule.zones.includes('exile')
        || fromLibraryZone && rule.zones.includes('library')
        || fromCommandZone && rule.zones.includes('command'))))
  if (zoneCastBlocker) return false

  if (fromGraveyardZone && option.seatId === chooserSeatId
    && isBlockedFromOwnGraveyardByShamansTrance(turnState, chooserSeatId)) {
    return false
  }
  if (isCardLockedByFirestormPhoenix(turnState, card.id)) return false
  if (hasCircuCastProhibition(seats, turnState, chooserSeatId, card, { cardHasRule, hasLostAllAbilities })) return false
  if (getNullChamberBlockError(card.name, seats, turnState, cardHasRule, hasLostAllAbilities)) return false
  if (isCorneredMarketProhibited(seats, turnState, card, false, cardHasRule)) return false

  const castingStatics = getPlayerStatics(seats, turnState, chooserSeatId)

  if (castingStatics.spellsEachTurnLimit !== null
    && (turnState.spellCastCountsBySeatThisTurn?.[chooserSeatId] ?? 0) >= castingStatics.spellsEachTurnLimit) {
    return false
  }

  const inSorceryTimingWindow = turnState.activeSeatId === chooserSeatId
    && ['precombatMain', 'postcombatMain'].includes(turnState.step)
    && (turnState.stack ?? []).length === 0
  if (castingStatics.castOnlyAsSorcery === true && !inSorceryTimingWindow) {
    return false
  }

  const candidateFaces = collectCandidateFaces(card, option)
  if (candidateFaces.length === 0) return false

  return candidateFaces.some((faceInfo) =>
    canLegallyCastFace(seats, turnState, seat, card, option, faceInfo, castingStatics, castZone))
}

export function canDeclineCastOffer(seats, turnState, decision) {
  if (decision?.type !== 'castOffer') return false
  if (!decision.mustCast) return true
  const options = Array.isArray(decision.options) ? decision.options : []
  return !options.some((option) => canLegallyCastOfferOption(seats, turnState, decision.chooserSeatId, option, decision))
}
