import { shouldKeepCountersOnMove } from '../engine/domains/layers-and-text.mjs'
import { bumpExileGen, stripZoneChangeCounters } from '../engine/zone-generation.mjs'
import { hasDyingAloneWatcher } from '../engine/domains/combat-statics.mjs'
import { isZurgoCantSacrifice } from '../engine/domains/trigger-and-counter-statics.mjs'
import { cantBeSacrificedByOwnRule, putDyingCreatureIntoHand } from '../engine/player-and-venture-rules.mjs'
import {
  applyDiesExileReplacement,
  clearLeaveBattlefieldExile,
  diesReplacementEventFields,
  leavesBattlefieldToExile,
  runDiesReplacementProgram,
  exilesInsteadOfDying,
} from '../engine/zone-replacements.mjs'
import {
  diesInfoFromGraveyardReplacement,
  getHeldChosenGraveyardReplacement,
  graveyardDestination,
  putCardIntoGraveyard,
  holdGraveyardReplacements,
} from './graveyard-moves.mjs'
import { normalizeLand } from '../engine/card-definition.mjs'
import { randomInt } from '../engine/random.mjs'
import { restoreSculptingSteelCopy } from '../card-rules/card-copy.mjs'
import { clearRulesFaceDownFlags } from '../faces/face-down-identity.mjs'
import { noteLastAttachments } from '../engine/source-object.mjs'
import { setFirestormPhoenixPlayLock } from '../engine/domains/zone-and-target-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getLandRulesDefinition,
  hasLostAllAbilities,
  isCreature,
  restoreAwakenedLandCharacteristics,
} from '../rules-characteristics.mjs'
import { cardHasRule, getCardRuleDefinition, isSacrificeProhibitedByPlayerStatics } from '../card-rules.mjs'
import { adjustPermanentCounter, getCounterAmount, getPermanentCounterTypes } from './rules-counters.mjs'
import { getAdditionalPlusOneCounters } from './counter-replacements.mjs'
import { clearExileState } from '../engine/exile-and-escape-helpers.mjs'
import { engineSchemas, replacementBoundToCard, startProcedure } from './effect-schemas.mjs'
import { wouldAbandonedSarcophagusExileCard } from './turn-tracking.mjs'
import { changeLifeTotalForRules, dyingCreatureReplacementInfo } from './replacements.mjs'
import {
  getMergedPermanentComponents,
  clearCardAttachments,
  countBattlefieldExit,
  recordLastKnownInformation,
  returnCardsLinkedToLeavingSource,
  restoreControlLinkedPermanents,
} from './lki-and-attachments.mjs'

export function applyShelteredValleyEntryReplacement(seats, turnState, controllerSeatId, card) {
  if (normalizeLand(getLandRulesDefinition(card))?.onEntry.sacrificeOtherSameNamePermanents !== true) {
    return { ok: true, sacrifices: [] }
  }
  const controller = seats.find((seat) => seat.id === controllerSeatId)
  if (!controller) return { ok: false, error: 'The entering land controller is no longer in the game.' }
  const existingPermanents = controller.battlefieldCards.filter((permanent) =>
    permanent.id !== card.id
    && permanent.name?.toLocaleLowerCase('en') === card.name.toLocaleLowerCase('en'))
  const sacrifices = []
  for (const permanent of existingPermanents) {
    const sacrifice = sacrificePermanentForRules(seats, turnState, permanent.id)
    if (!sacrifice) {
      return {
        ok: false,
        error: `A permanent named ${card.name} could not be sacrificed as it entered.`,
      }
    }
    sacrifices.push(sacrifice)
  }
  return { ok: true, sacrifices }
}

export function movePermanentFromBattlefield(seats, turnState, cardId, reason) {
  // RV43S: where it goes is read while it is still on the battlefield (614.12): a replacement of its own source applies to it.
  const leaving = findBattlefieldCard(seats, cardId)?.card
  const release = leaving ? holdGraveyardReplacements(seats, turnState, [leaving]) : () => {}
  try { return leavePermanentFromBattlefield(seats, turnState, cardId, reason) } finally { release() }
}

function leavePermanentFromBattlefield(seats, turnState, cardId, reason) {
  const found = findBattlefieldCard(seats, cardId)
  if (!found) return null
  const { seat, card } = found
  if (reason === 'sacrifice' && !isSacrificeAllowed(seats, cardId, card, turnState)) return null
  if (reason === 'destroy' && /\bLand\b/i.test(deriveCardCharacteristics(
    card, turnState.continuousEffects ?? [], seats, turnState,
  ).typeLine)) {
    const protections = card.pyramidsProtectionEffects ?? []
    const protectionIndex = protections.findIndex((effect) =>
      effect.turnNumber === turnState.turnNumber)
    if (protectionIndex >= 0) {
      protections.splice(protectionIndex, 1)
      if (protections.length === 0) delete card.pyramidsProtectionEffects
      card.damageMarked = 0
      card.deathtouchDamageMarked = false
      return {
        event: { type: 'land-destruction-replaced', cardId: card.id, seatId: seat.id },
        cardName: card.name,
        source: 'battlefield',
        destination: 'battlefield',
      }
    }
  }
  if (reason === 'destroy'
    && Number.isSafeInteger(card.shieldCounters) && card.shieldCounters > 0) {
    card.shieldCounters -= 1
    if (card.shieldCounters === 0) delete card.shieldCounters
    return {
      event: {
        type: 'counter-removed',
        cardId: card.id,
        seatId: seat.id,
        counterType: 'shield',
        amount: 1,
      },
      cardName: card.name,
      source: 'battlefield',
      destination: 'battlefield',
    }
  }
  const wasSuspected = (turnState.continuousEffects ?? []).some((effect) =>
    effect.designation === 'suspected' && effect.targetCardId === card.id)
  const rawCharacteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
  const characteristics = wasSuspected ? { ...rawCharacteristics, suspected: true } : rawCharacteristics
  const isCreatureCard = isCreature(card, characteristics)
  const chosen = reason !== 'exile' ? getHeldChosenGraveyardReplacement(turnState, card.id, seats) : undefined
  let finalityReplaced = false
  let stoneOfErechReplaced = false
  let abandonedSarcophagusReplaced = false
  let legacyWeaponReplaced = false
  let nineRingedBoReplaced = false
  let darknessCrystal = null
  let darknessCrystalSourceId = null
  let nexusReplacement = false
  let chosenLeaveExile = false
  let diesInsteadInfo = null
  let diesInstead = null
  let toLibraryTop = false
  let graveyardInstead = 'graveyard'
  let destinationReason = reason
  if (chosen !== undefined) {
    darknessCrystal = chosen?.darknessCrystal === true
      ? (seats.find((candidate) => candidate.id === chosen.darknessCrystalSeatId) ?? null)
      : null
    darknessCrystalSourceId = chosen?.darknessCrystal === true ? (chosen.darknessCrystalSourceId ?? null) : null
    nexusReplacement = chosen?.nexusReplacement === true
    legacyWeaponReplaced = chosen?.legacyWeapon === true
    finalityReplaced = chosen?.diesInfo?.replacedBy?.finality === true || chosen?.diesInfo?.replacedBy?.diesExiled === true
    stoneOfErechReplaced = chosen?.stoneOfErech === true
    abandonedSarcophagusReplaced = chosen?.abandonedSarcophagus === true
    nineRingedBoReplaced = chosen?.diesInfo?.replacedBy?.exileIfWouldDie === true
    chosenLeaveExile = chosen?.diesInfo?.replacedBy?.leaveExile === true
    if (!darknessCrystal && !nexusReplacement && !legacyWeaponReplaced && !finalityReplaced
      && !stoneOfErechReplaced && !abandonedSarcophagusReplaced && !nineRingedBoReplaced && !chosenLeaveExile) {
      diesInsteadInfo = chosen
        ? (chosen.diesInfo ? structuredClone(chosen.diesInfo) : diesInfoFromGraveyardReplacement(chosen.replacement))
        : null
      diesInstead = diesInsteadInfo?.destination ?? null
    }
    toLibraryTop = diesInstead === 'libraryTop' || diesInstead === 'libraryBottom'
    destinationReason = diesInstead === 'hand' ? 'hand'
      : diesInstead === 'exile' || darknessCrystal || nexusReplacement || chosenLeaveExile
        || finalityReplaced || stoneOfErechReplaced || abandonedSarcophagusReplaced || nineRingedBoReplaced
        ? 'exile'
        : legacyWeaponReplaced || toLibraryTop || diesInstead === 'libraryShuffle'
          ? 'library'
          : reason
  } else {
    finalityReplaced = reason !== 'exile' && (getCounterAmount(card, 'finality') > 0 || exilesInsteadOfDying(card, seats, turnState))
    stoneOfErechReplaced = reason !== 'exile'
      && isCreatureCard
      && seats.some((stoneController) => stoneController.id !== seat.id
        && (stoneController.battlefieldCards ?? []).some((permanent) =>
          cardHasRule(permanent, 'exilesOpponentCreaturesInsteadOfDying', seats, turnState) === true))
    abandonedSarcophagusReplaced = reason !== 'exile'
      && wouldAbandonedSarcophagusExileCard(seats, card)
    legacyWeaponReplaced = reason !== 'exile'
      && cardHasRule(card, 'shufflesIntoOwnerLibraryIfPutIntoGraveyard') === true
    // "If that creature would die this turn, exile it instead": a creature or
    // planeswalker dies when it is put into a graveyard from the battlefield in
    // any way (700.4): destroyed, sacrificed or by a state-based action.
    const dyingCharacteristics = Number.isSafeInteger(card.exileIfWouldDieUntilTurn)
      && card.exileIfWouldDieUntilTurn === turnState.turnNumber
      ? characteristics : null
    nineRingedBoReplaced = reason !== 'exile' && dyingCharacteristics !== null
      && (isCreatureCard || /\bPlaneswalker\b/i.test(dyingCharacteristics.typeLine ?? card.type_line ?? ''))
    darknessCrystal = reason !== 'exile' && isCreatureCard && card.isToken !== true
      ? seats.find((candidate) => candidate.id !== seat.id
        && (candidate.battlefieldCards ?? []).some((permanent) =>
          cardHasRule(permanent, 'exilesOpponentNontokenCreaturesWithLifeGain') === true))
      : null
    nexusReplacement = reason !== 'exile'
      && cardHasRule(card, 'exilesSelfAndGrantsExtraTurn') === true
    // RM1: "if <it> would die, exile it [put it on top of its owner's library]
    // instead", a creature put into a graveyard from the battlefield (700.4).
    diesInsteadInfo = ['sacrifice', 'destroy', 'legend-rule'].includes(reason) && isCreatureCard
      && !legacyWeaponReplaced && !nineRingedBoReplaced && !darknessCrystal && !nexusReplacement
      && !leavesBattlefieldToExile(card, seats, turnState)
      ? dyingCreatureReplacementInfo(seats, turnState, card, seat) : null
    diesInstead = diesInsteadInfo?.destination ?? null
    // B6: 'libraryBottom' goes to the library as 'libraryTop' does, on the bottom.
    toLibraryTop = diesInstead === 'libraryTop' || diesInstead === 'libraryBottom'
    // MV1: a noncreature permanent (or one leaving for another reason) a
    // graveyard replacement sends elsewhere.
    graveyardInstead = diesInstead === null && !legacyWeaponReplaced && !nineRingedBoReplaced && !darknessCrystal
      && !nexusReplacement && !leavesBattlefieldToExile(card, seats, turnState) && !finalityReplaced && !stoneOfErechReplaced
      && !abandonedSarcophagusReplaced && !['exile', 'library'].includes(reason) && card.unearthThisTurn !== true
      ? graveyardDestination(card, 'battlefield', { seats, turnState }) : 'graveyard'
    destinationReason = diesInstead === 'hand' ? 'hand' : diesInstead === 'exile' || graveyardInstead === 'exile'
      ? 'exile'
      : legacyWeaponReplaced || toLibraryTop || diesInstead === 'libraryShuffle' || graveyardInstead === 'libraryShuffle'
      ? 'library'
      : nineRingedBoReplaced
        ? 'exile'
        : darknessCrystal || nexusReplacement
          ? 'exile'
        : leavesBattlefieldToExile(card, seats, turnState) && reason !== 'exile'
          ? 'exile'
          : finalityReplaced || stoneOfErechReplaced || abandonedSarcophagusReplaced ? 'exile' : reason
  }
  delete card.monumentToPerfectionAnimated
  clearLeaveBattlefieldExile(card)
  delete card.exileIfWouldDieUntilTurn
  const plusOneCounters = Number.isSafeInteger(card.plusOneCounters) ? card.plusOneCounters : 0
  const minusOneCounters = Number.isSafeInteger(card.minusOneCounters) ? card.minusOneCounters : 0
  const hatchlingCounters = Number.isSafeInteger(card.hatchlingCounters)
    ? card.hatchlingCounters
    : 0
  const bountyCounters = Number.isSafeInteger(card.bountyCounters) ? card.bountyCounters : 0
  const earthbendReturnPending = card.earthbendReturnPending === true
  for (const battlefieldSeat of seats) {
    for (const permanent of battlefieldSeat.battlefieldCards ?? []) {
      if (!Array.isArray(permanent.doesNotUntapWhileSourceTappedCardIds)) continue
      permanent.doesNotUntapWhileSourceTappedCardIds =
        permanent.doesNotUntapWhileSourceTappedCardIds.filter((sourceCardId) =>
          sourceCardId !== card.id)
      if (permanent.doesNotUntapWhileSourceTappedCardIds.length === 0) {
        delete permanent.doesNotUntapWhileSourceTappedCardIds
      }
    }
  }
  delete card.doesNotUntapWhileSourceTappedCardIds
  delete card.doesNotUntapWhileSourceControlled
  delete card.cantBeBlockedBySeatIdsUntilTurn
  // "Blocks this turn if able" applies to the object, not a later one (400.7).
  delete card.mustBlockTurnNumber
  delete card.mustAttackCombat
  delete card.mustBlockCombat
  // AR1: "attacks <player> this turn if able" applies to the object (400.7).
  delete card.mustAttackPlayer
  // "If it was kicked" refers to the permanent, not a later object.
  delete card.paidOptionalCosts
  delete card.attachedToGraveyardCardId
  delete card.p65eAnimateDeadTargetId
  delete card.p65eAnimateDeadTargetExits
  delete card.goadedBySeatIds
  delete card.goadedForeverBySeatIds
  delete card.goadedWhileSourceOnBattlefield
  // A14: "goaded for as long as they control it" is the permanent's (400.7).
  delete card.goadedWhileControlledBy
  delete card.mustAttackNextCombat
  delete card.cantAttackSeatWhileCounter
  delete card.mustBlockAllAttackersTurnNumber
  delete card.cantBeSacrificedThisTurn
  delete card.cantBeSacrificedForGame
  delete card.cantBeSacrificedUntil
  // TF3 (round 29): a battle's protector and defense, and a Siege's defeat, are the permanent's (400.7).
  for (const field of ['battleProtectorSeatId', 'defenseCounters', 'showDefenseCounters', 'siegeDefeated', 'siegeDefeatTriggerOnStack']) delete card[field]
  // Detain (701.35a) applies to the permanent, not a later object (400.7).
  delete card.cantAttackBlockUntilNextTurn
  delete card.activatedAbilitiesDisabledUntilNextTurn
  delete card.imprintedCardId
  delete card.imprintedCardName
  delete card.imprintedCardColors
  delete card.imprintedCardTypeLine
  // TRK (CR 701.72c / 400.7): assimilation link applies only to this permanent object.
  delete card.assimilatedWithCardId
  delete card.assimilatedWithSourceExits
  // SC2: control statics applied to the permanent, not a later object.
  delete card.staticControlEffects
  delete card.staticControlBaseSeatId
  const hasCounters = getPermanentCounterTypes(card).length > 0
  const attachedEquipmentCardIds = seats.flatMap((battlefieldSeat) =>
    (battlefieldSeat.battlefieldCards ?? [])
      .filter((candidate) => candidate.attachedToCardId === card.id
        && /\bEquipment\b/i.test(candidate.type_line ?? ''))
      .map((candidate) => candidate.id))
  const attachedAuraCardIds = seats.flatMap((battlefieldSeat) =>
    (battlefieldSeat.battlefieldCards ?? [])
      .filter((candidate) => candidate.attachedToCardId === card.id
        && /\bAura\b/i.test(candidate.type_line ?? ''))
      .map((candidate) => candidate.id))
  const attachedAuraControllerSeatIds = seats.flatMap((battlefieldSeat) =>
    (battlefieldSeat.battlefieldCards ?? []).some((candidate) =>
      candidate.attachedToCardId === card.id
      && /\bAura\b/i.test(candidate.type_line ?? ''))
      ? [battlefieldSeat.id]
      : [])
  // P6.4D (Hateful Eidolon): count of Auras controlled by each seat attached to this permanent as it died.
  const attachedAuraCountsBySeat = {}
  for (const battlefieldSeat of seats) {
    const cnt = (battlefieldSeat.battlefieldCards ?? []).filter((candidate) =>
      candidate.attachedToCardId === card.id && /\bAura\b/i.test(candidate.type_line ?? '')).length
    if (cnt > 0) attachedAuraCountsBySeat[battlefieldSeat.id] = cnt
  }
  // P6.4D (Thijarian Witness, CR 506.5): was attacking alone or blocking alone.
  const currentAttackers = turnState?.attackers ?? turnState?.combat?.attackers ?? []
  const currentBlockers = turnState?.blockers ?? turnState?.combat?.blockers ?? []
  const uniqueBlockerIds = new Set(currentBlockers.map((b) => b.cardId))
  const wasAttackingOrBlockingAlone = (currentAttackers.length === 1 && currentAttackers[0]?.cardId === card.id)
    || (uniqueBlockerIds.size === 1 && uniqueBlockerIds.has(card.id))
  const attachedToCardId = typeof card.attachedToCardId === 'string'
    ? card.attachedToCardId
    : undefined
  clearCardAttachments(seats, card.id)
  seat.battlefieldCards.splice(seat.battlefieldCards.findIndex((item) => item.id === card.id), 1)
  seat.battlefieldCount = seat.battlefieldCards.length
  turnState.continuousEffects = (turnState.continuousEffects ?? [])
    .filter((effect) => effect.targetCardId !== card.id)
  turnState.replacementEffects = (turnState.replacementEffects ?? [])
    .filter((effect) => !replacementBoundToCard(effect, card.id))
  const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
  const returnedPermanentEntries = returnCardsLinkedToLeavingSource(seats, card, turnState)
  restoreControlLinkedPermanents(seats, card.id, true, { turnState, events: returnedPermanentEntries })
  const isTawnosCoffin = cardHasRule(card, 'returnsExiledCreatureTappedWithCountersAndAurasOnLeave') === true
  if (cardHasRule(card, 'returnsExiledCreatureOnLeave') === true || isTawnosCoffin) {
    for (const exileSeat of seats) {
      const linkedCards = (exileSeat.exileCards ?? [])
        .filter((exiledCard) => exiledCard.exiledWithCardId === card.id)
      const linkedCreatures = linkedCards.filter((exiledCard) => /\bCreature\b/i.test(exiledCard.type_line ?? ''))
      for (const linkedCreature of linkedCreatures) {
        const linkedOwner = seats.find((item) => item.id === linkedCreature.ownerSeatId) ?? exileSeat
        const cIdx = exileSeat.exileCards.indexOf(linkedCreature)
        if (cIdx >= 0) exileSeat.exileCards.splice(cIdx, 1)
        exileSeat.exileCount = exileSeat.exileCards.length
        clearExileState(linkedCreature)
        linkedCreature.rotation = isTawnosCoffin ? 90 : 0
        linkedCreature.damageMarked = 0
        linkedCreature.deathtouchDamageMarked = false
        if (isTawnosCoffin) {
          for (const [counterType, amount] of Object.entries(linkedCreature.tawnosCoffinCounters ?? {})) {
            adjustPermanentCounter(linkedCreature, counterType,
              amount + (counterType === '+1/+1'
                ? getAdditionalPlusOneCounters(linkedOwner, linkedCreature, amount, seats, turnState) : 0))
          }
          const auraIds = new Set(linkedCreature.tawnosCoffinAuraCardIds ?? [])
          delete linkedCreature.tawnosCoffinCounters
          delete linkedCreature.tawnosCoffinAuraCardIds
          for (const aura of linkedCards.filter((item) => auraIds.has(item.id))) {
            const aIdx = exileSeat.exileCards.indexOf(aura)
            if (aIdx < 0) continue
            const auraOwner = seats.find((item) => item.id === aura.ownerSeatId) ?? exileSeat
            exileSeat.exileCards.splice(aIdx, 1)
            exileSeat.exileCount = exileSeat.exileCards.length
            clearExileState(aura)
            aura.attachedToCardId = linkedCreature.id
            auraOwner.battlefieldCards ??= []
            auraOwner.battlefieldCards.push(aura)
            auraOwner.battlefieldCount = auraOwner.battlefieldCards.length
            returnedPermanentEntries.push({
              type: 'permanent-entered', cardId: aura.id, seatId: auraOwner.id,
              ownerSeatId: Number.isSafeInteger(aura.ownerSeatId) ? aura.ownerSeatId : auraOwner.id,
              cardName: aura.name, typeLine: aura.type_line, sourceZone: 'exile',
            })
          }
        } else {
          linkedCreature.plusOneCounters = 0
          linkedCreature.minusOneCounters = 0
          linkedCreature.showPlusOneCounters = false
          linkedCreature.showMinusOneCounters = false
        }
        linkedOwner.battlefieldCards ??= []
        linkedOwner.battlefieldCards.push(linkedCreature)
        linkedOwner.battlefieldCount = linkedOwner.battlefieldCards.length
        returnedPermanentEntries.push({
          type: 'permanent-entered', cardId: linkedCreature.id, seatId: linkedOwner.id,
          ownerSeatId: Number.isSafeInteger(linkedCreature.ownerSeatId)
            ? linkedCreature.ownerSeatId : linkedOwner.id,
          cardName: linkedCreature.name, typeLine: linkedCreature.type_line,
          keywords: linkedCreature.keywords ?? [], sourceZone: 'exile',
        })
      }
    }
  }
  // Last known information: the snapshot keeps the counters the permanent
  // had as it left (The Ozolith reads them), although the card loses them.
  const leavingCounters = structuredClone(Object.fromEntries(Object.entries(card)
    .filter(([property, amount]) => property.endsWith('Counters') && Number.isSafeInteger(amount) && amount > 0
      || property === 'counters' && amount && typeof amount === 'object')))
  card.ownerSeatId = ownerSeatId
  card.plusOneCounters = 0
  card.minusOneCounters = 0
  card.chargeCounters = 0
  delete card.damagedTurnNumber
  delete card.noncombatDamagedTurnNumber
  delete card.hasDealtDamage
  delete card.hasDealtCombatDamage
  delete card.shieldCounters
  delete card.shadowCounters
  delete card.indestructibleCounters
  delete card.permanentSubtypes
  delete card.landGrantedFirebendingUntilEndOfTurn
  delete card.landGrantedTreasureTriggerTurnNumber
  delete card.hatchlingCounters
  delete card.miningCounters
  delete card.depletionCounters
  delete card.luckCounters
  delete card.chosenLandName
  card.showPlusOneCounters = false
  card.damageMarked = 0
  card.deathtouchDamageMarked = false
  delete card.sagaGrantedLandAbilities
  card.isRenowned = false
  card.isMonstrous = false
  card.isCaseSolved = false
  delete card.becameAura
  delete card.warpExileTurnNumber
  clearRulesFaceDownFlags(card)
  delete card.exhaustUsedAbilityIndexes
  delete card.fadeCounters
  delete card.timeCounters
  delete card.finalityCounters
  delete card.ageCounters
  delete card.enlistPowerBonus
  card.isFlipped = false
  card.rotation = 0
  const unearthed = chosen !== undefined ? chosenLeaveExile : card.unearthThisTurn === true
  const leavingCardSnapshot = { ...structuredClone(card), ...leavingCounters }
  restoreSculptingSteelCopy(card)
  if (card.isToken !== true && destinationReason === 'exile') {
    const components = getMergedPermanentComponents(card)
    for (const component of components) {
      const owner = seats.find((item) => item.id === component.ownerSeatId) ?? seat
      owner.exileCards ??= []
      if (darknessCrystal && component.id === card.id) {
        const source = (darknessCrystalSourceId
          ? darknessCrystal.battlefieldCards?.find((permanent) => permanent.id === darknessCrystalSourceId)
          : null)
          ?? darknessCrystal.battlefieldCards?.find((permanent) =>
            cardHasRule(permanent, 'exilesOpponentNontokenCreaturesWithLifeGain', seats, turnState) === true)
        if (source) {
          component.exiledWithCardId = source.id
          const lifeRes = changeLifeTotalForRules(
            seats, turnState, darknessCrystal.id, 2, returnedPermanentEntries, {},
            { allowDecision: Boolean(engineSchemas.startProcedure) && !turnState?.pendingKeywordChoice },
          )
          if (lifeRes?.pendingReplacementOrder && engineSchemas.startProcedure && !turnState?.pendingKeywordChoice) {
            const pending = lifeRes.pendingReplacementOrder
            const seatId = pending.event?.targetSeatId ?? pending.event?.seatId ?? darknessCrystal.id
            startProcedure(seats, turnState, {
              kind: 'lifeGainReplacement',
              controllerSeatId: seatId,
              sourceCardId: source.id,
              label: source.name ?? 'The Darkness Crystal',
              program: [{ op: 'gainLife', players: { seat: seatId }, amount: Math.max(0, pending.event?.amount ?? 2), replacementOrder: pending }],
            }, returnedPermanentEntries)
          }
        }
      }
      delete component.mutateStack
      delete component.augmentStack
      bumpExileGen(component)
      owner.exileCards.push(component)
      owner.exileCount = owner.exileCards.length
      if (component.id === card.id && diesInstead === 'exile') applyDiesExileReplacement(component, diesInsteadInfo.replacedBy, turnState, owner.id)
    }
  } else if (destinationReason === 'hand') {
    // A13 / P6.4E: "return it to its owner's hand instead" (+ Firestorm Phoenix revealed-in-hand play lock).
    for (const component of getMergedPermanentComponents(card)) {
      const destOwnerId = component.ownerSeatId ?? ownerSeatId
      putDyingCreatureIntoHand(seats, seat, component, destOwnerId)
      if (diesInsteadInfo?.replacedBy?.firestormPhoenix === true) {
        component.revealedInHand = true
        setFirestormPhoenixPlayLock(turnState, component.id, destOwnerId)
      }
    }
  } else if (card.isToken !== true && destinationReason === 'library') {
    const components = getMergedPermanentComponents(card)
    for (const component of components) {
      const owner = seats.find((item) => item.id === component.ownerSeatId) ?? seat
      owner.mainDeck ??= []
      if (toLibraryTop && diesInstead === 'libraryBottom') owner.mainDeck.unshift(component)
      else owner.mainDeck.push(component)
      // RM1: on top (the end of mainDeck), not shuffled in.
      if (toLibraryTop) {
        owner.deckCount = owner.mainDeck.length
        continue
      }
      for (let index = owner.mainDeck.length - 1; index > 0; index -= 1) {
        const swapIndex = randomInt(index + 1)
        ;[owner.mainDeck[index], owner.mainDeck[swapIndex]] =
          [owner.mainDeck[swapIndex], owner.mainDeck[index]]
      }
      owner.deckCount = owner.mainDeck.length
    }
  } else if (card.isToken !== true && !unearthed) {
    const components = getMergedPermanentComponents(card)
    for (const component of components) {
      const owner = seats.find((item) => item.id === component.ownerSeatId) ?? seat
      delete component.mutateStack
      delete component.augmentStack
      putCardIntoGraveyard(owner, component, { from: 'battlefield', seats, turnState })
    }
  } else if (card.isToken !== true) {
    const components = getMergedPermanentComponents(card)
    for (const component of components) {
      const owner = seats.find((item) => item.id === component.ownerSeatId) ?? seat
      owner.exileCards ??= []
      delete component.mutateStack
      delete component.augmentStack
      bumpExileGen(component)
      owner.exileCards.push(component)
      owner.exileCount = owner.exileCards.length
    }
  }
  recordLastKnownInformation(turnState, card.id, characteristics, leavingCardSnapshot, seat.id)
  noteLastAttachments(seats, turnState, card.id, { attachedAuraCardIds, attachedEquipmentCardIds })
  // RV42: what it was attached to (the attachments are cleared before the snapshot is taken), kept out of the serialized state.
  const lastKnown = (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === card.id)
  if (lastKnown && typeof card.lastAttachedToCardId === 'string') {
    Object.defineProperty(lastKnown, 'attachedToCardId', { value: card.lastAttachedToCardId, enumerable: false, configurable: true })
  }
  countBattlefieldExit(card)
  // B18: "instead exile it and <program>": its events follow the leave event (as returned permanents' do).
  if (diesInstead === 'exile') {
    runDiesReplacementProgram(seats, turnState, diesInsteadInfo?.replacedBy, card, characteristics.power, returnedPermanentEntries)
  }
  const event = {
    type: destinationReason === 'library' || destinationReason === 'hand'
      ? 'permanent-left-battlefield'
      : destinationReason === 'exile'
        ? isCreatureCard ? 'creature-exiled' : 'permanent-exiled'
        : isCreatureCard && !unearthed
        ? 'creature-died'
        : reason === 'destroy' ? 'permanent-destroyed'
          : reason === 'legend-rule' ? 'permanent-left-battlefield' : 'permanent-sacrificed',
    seatId: seat.id,
    cardId: card.id,
    cardSnapshot: leavingCardSnapshot,
    leftBattlefield: true,
    name: leavingCardSnapshot.name,
    scryfallUri: card.scryfall_uri,
    typeLine: leavingCardSnapshot.type_line,
    oracleText: leavingCardSnapshot.oracle_text,
    landRulesDefinition: leavingCardSnapshot.landRulesDefinition,
    keywords: leavingCardSnapshot.keywords ?? [],
    keywordValues: leavingCardSnapshot.keywordValues,
    ...(isCreatureCard && Number.isSafeInteger(characteristics.power)
      ? { power: characteristics.power, targetCreaturePower: characteristics.power }
      : {}),
    ...(isCreatureCard && Number.isSafeInteger(characteristics.toughness)
      ? { toughness: characteristics.toughness }
      : {}),
    tokens: card.tokens ?? [],
    isRenowned: false,
    ownerSeatId,
    bountyCounters,
    destination: card.isToken === true
      ? 'ceases to exist'
      : destinationReason === 'library' || destinationReason === 'hand' ? destinationReason
        : destinationReason === 'exile' || unearthed ? 'exile' : 'graveyard',
    blitzDeathDraw: card.blitzDeathDraw === true,
    ...(Number.isSafeInteger(card.diesExileAndGainLife) && card.diesExileAndGainLife > 0
      ? { diesExileAndGainLife: card.diesExileAndGainLife } : {}),
    offspringPaid: card.offspringPaid === true,
    ...(earthbendReturnPending ? { earthbendReturn: true } : {}),
    ...(returnedPermanentEntries.length > 0
      ? { returnedPermanentEntries }
      : {}),
    plusOneCounters,
    minusOneCounters,
    hatchlingCounters,
    isToken: card.isToken === true,
    reason,
    ...(attachedToCardId ? { attachedToCardId } : {}),
    ...(attachedEquipmentCardIds.length > 0 ? { attachedEquipmentCardIds } : {}),
    ...(attachedAuraCardIds.length > 0 ? { attachedAuraCardIds } : {}),
    ...(Object.keys(attachedAuraCountsBySeat).length > 0 ? { attachedAuraCountsBySeat } : {}),
    ...(wasAttackingOrBlockingAlone && hasDyingAloneWatcher(seats, getCardRuleDefinition) ? { wasAttackingOrBlockingAlone: true } : {}),
    ...(attachedAuraControllerSeatIds.length > 0
      ? { attachedAuraControllerSeatIds }
      : {}),
    hasCounters,
    ...(darknessCrystal ? {
      darknessCrystalLifeGainSeatId: darknessCrystal.id,
      darknessCrystalLifeGain: 2,
    } : {}),
    ...(nexusReplacement ? {
      extraTurnScheduledSeatId: seat.id,
    } : {}),
    ...diesReplacementEventFields(diesInsteadInfo),
    destination: card.isToken === true
      ? 'ceases to exist'
      : destinationReason === 'library' || destinationReason === 'hand' ? destinationReason
        : destinationReason === 'exile' || unearthed ? 'exile' : 'graveyard',
  }
  restoreAwakenedLandCharacteristics(card)
  delete card.earthbendReturnPending
  if (card.unearthGrantedHaste) {
    card.keywords = card.keywords.filter((keyword) => keyword.toLocaleLowerCase('en') !== 'haste')
  }
  delete card.blitzDeathDraw
  delete card.diesExileAndGainLife
  delete card.sacrificeAtNextCleanup
  delete card.blitzSacrificeTurnNumber
  delete card.dashReturnTurnNumber
  delete card.blitzHasteUntilTurnEnd
  delete card.dashHasteUntilTurnEnd
  delete card.sokenzanHasteUntilTurnEnd
  delete card.hasteBlockingRestrictionTurnNumber
  delete card.landManaGrantedHasteUntilEndOfTurn
  delete card.landGrantedFirebendingUntilEndOfTurn
  delete card.landGrantedTreasureTriggerTurnNumber
  delete card.enlistPowerBonus
  delete card.riotHasteUntilTurnEnd
  delete card.activatedAbilityUsedIndexes
  delete card.unearthGrantedHaste
  delete card.unearthThisTurn
  delete card.unearthControllerSeatId
  delete card.unearthTurnNumber
  delete card.sacrificeAtNextEndStepTurnNumber
  delete card.sacrificeAtNextEndStepControllerSeatId
  delete card.sacrificeAtNextEndStepSourceCardId
  if (nexusReplacement) {
    turnState.extraTurnSeatIds ??= []
    turnState.extraTurnSeatIds.push(seat.id)
  }
  return {
    event,
    cardName: leavingCardSnapshot.name,
    source: 'battlefield',
    destination: card.isToken === true
      ? 'cease to exist'
      : destinationReason === 'library' || destinationReason === 'hand' ? destinationReason
        : destinationReason === 'exile' || unearthed ? 'exile' : 'graveyard',
  }
}

export function exilePermanentForRules(seats, turnState, cardId) {
  return movePermanentFromBattlefield(seats, turnState, cardId, 'exile')
}

function isSacrificeAllowed(seats, cardId, card, turnState = null) {
  // "This creature can't be sacrificed" (an own `playerAndPermanentRule`).
  return card.cantBeSacrificedThisTurn !== true && card.cantBeSacrificedForGame !== true && card.cantBeSacrificedUntil === undefined
    && !cantBeSacrificedByOwnRule(seats, card)
    && !(card.oracle_text ?? '').split(/\r?\n/)
    .some((line) => /^This artifact can't be sacrificed\.$/i.test(line))
    && !seats.some((seat) => (seat.battlefieldCards ?? []).some((equipment) =>
      equipment.attachedToCardId === cardId && equipment.attachedCantBeSacrificed === true))
    // P6.4F (Garland, Royal Kidnapper): creatures you control but don't own can't be sacrificed.
    && !(() => {
      const controller = seats.find((s) => (s.battlefieldCards ?? []).some((c) => c.id === cardId))
      if (!controller || card.ownerSeatId === undefined || card.ownerSeatId === controller.id) return false
      if (!/\bCreature\b/i.test(String(card.type_line ?? ''))) return false
      return (controller.battlefieldCards ?? []).some((perm) =>
        cardHasRule(perm, 'unownedCreaturesCantBeSacrificed', seats) === true)
    })()
    && !(() => {
      if (!turnState) return false
      const controller = findBattlefieldCard(seats, cardId)?.seat
      return Boolean(controller && isZurgoCantSacrifice(seats, turnState, controller, card, {
        cardHasRule,
        hasLostAllAbilities,
        deriveCharacteristics: deriveCardCharacteristics,
      }))
    })()
    && !(() => {
      const controller = findBattlefieldCard(seats, cardId)?.seat
      return Boolean(controller && isSacrificeProhibitedByPlayerStatics(seats, turnState, controller.id, card))
    })()
}

export function canSacrificePermanentForRules(seats, cardId, turnState = null) {
  const found = findBattlefieldCard(seats, cardId)
  return Boolean(found && isSacrificeAllowed(seats, cardId, found.card, turnState))
}

export function sacrificePermanentForRules(seats, turnState, cardId) {
  return movePermanentFromBattlefield(seats, turnState, cardId, 'sacrifice')
}

export function destroyPermanentForRules(seats, turnState, cardId) {
  return movePermanentFromBattlefield(seats, turnState, cardId, 'destroy')
}

export function putPermanentIntoGraveyardForRules(seats, turnState, cardId) {
  return movePermanentFromBattlefield(seats, turnState, cardId, 'legend-rule')
}
