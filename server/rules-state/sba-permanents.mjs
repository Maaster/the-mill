import { hasZeroLoyalty, leaveForZeroLoyalty } from '../engine/object-characteristics.mjs'
import { planeswalkerSurvivesZeroLoyalty } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { hasLethalDamageForOgreEnforcer } from '../engine/domains/combat-runtime.mjs'
import { hasZilorthaPowerAsLethal } from '../engine/domains/combat-and-damage-shields.mjs'
import { hasDyingAloneWatcher } from '../engine/domains/combat-statics.mjs'
import { shouldKeepCountersOnMove } from '../engine/domains/layers-and-text.mjs'
import { bumpExileGen, stripZoneChangeCounters } from '../engine/zone-generation.mjs'
import { putDyingCreatureIntoHand } from '../engine/player-and-venture-rules.mjs'
import { applyRegenerationControl } from '../engine/regeneration-and-cost-rules.mjs'
import {
  applyDiesExileReplacement,
  clearLeaveBattlefieldExile,
  diesReplacementEventFields,
  holdDiesReplacements,
  leavesBattlefieldToExile,
  runDiesReplacementProgram,
  exilesInsteadOfDying,
} from '../engine/zone-replacements.mjs'
import {
  getHeldChosenGraveyardReplacement,
  graveyardMoveReplacementChoice,
  putCardIntoGraveyard,
  shuffleLibrary,
} from './graveyard-moves.mjs'
import { noteLastAttachments } from '../engine/source-object.mjs'
import { setFirestormPhoenixPlayLock } from '../engine/domains/zone-and-target-rules.mjs'
import { isWorldPermanent } from '../engine/domains/mana-rules.mjs'
import {
  deriveCardCharacteristics,
  hasLostAllAbilities,
  isCreature,
  restoreAwakenedLandCharacteristics,
  withDerivationCache,
} from '../rules-characteristics.mjs'
import { cardHasRule, getCardRuleDefinition } from '../card-rules.mjs'
import { getCounterAmount, getPermanentCounterTypes } from './rules-counters.mjs'
import { engineSchemas, startProcedure, replacementBoundToCard } from './effect-schemas.mjs'
import { changeLifeTotalForRules, dyingCreatureReplacementChoice, dyingCreatureReplacementInfo } from './replacements.mjs'
import {
  getMergedPermanentComponents,
  clearCardAttachments,
  findUmbraArmorAura,
  countBattlefieldExit,
  awaitsEntryCopyChoice,
  holdCharacteristics,
  heldCharacteristics,
  recordLastKnownInformation,
  returnCardsLinkedToLeavingSource,
  lookBackEventFields,
  restoreControlLinkedPermanents,
  consumeRegenerationShield,
} from './lki-and-attachments.mjs'
import {
  movePermanentFromBattlefield,
  sacrificePermanentForRules,
  putPermanentIntoGraveyardForRules,
} from './battlefield-leaves.mjs'

function probeSbaDiesReplacementChoices(seats, turnState) {
  return withDerivationCache(seats, turnState, () => probeSbaDiesReplacementChoicesUncached(seats, turnState))
}

function probeSbaDiesReplacementChoicesUncached(seats, turnState) {
  const activeSeatIndex = seats.findIndex((seat) => seat.id === turnState.activeSeatId)
  const orderedSeats = activeSeatIndex < 0
    ? seats
    : [...seats.slice(activeSeatIndex), ...seats.slice(0, activeSeatIndex)]
  const choices = []
  for (const seat of orderedSeats) {
    if (seat.isEliminated) continue
    for (const card of seat.battlefieldCards ?? []) {
      if (getHeldChosenGraveyardReplacement(turnState, card.id, seats) !== undefined) continue
      const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      const isBattlefieldCreature = isCreature(card, characteristics)
      if (/\bPlaneswalker\b/i.test(characteristics.typeLine)
        && hasZeroLoyalty(card, characteristics.typeLine)
        && !planeswalkerSurvivesZeroLoyalty(seats, turnState, seat, card, getCardRuleDefinition)) {
        const pending = isBattlefieldCreature
          ? dyingCreatureReplacementChoice(seats, turnState, card, seat)
          : graveyardMoveReplacementChoice(seats, turnState, card, 'battlefield', { seat })
        if (pending) {
          choices.push({ eventIndex: card.id, chooserSeatId: pending.chooserSeatId, options: pending.options })
        }
        continue
      }
      if (!isBattlefieldCreature || awaitsEntryCopyChoice(card) || card.entryProgramPending === true) continue
      const damage = Number.isSafeInteger(card.damageMarked) ? card.damageMarked : 0
      const ogreOverride = hasLethalDamageForOgreEnforcer(seats, turnState, card, characteristics.toughness, characteristics)
      const zilorthaActive = hasZilorthaPowerAsLethal(seats, turnState, seat.id, cardHasRule, hasLostAllAbilities)
      const hasLethalDamage = ogreOverride !== null
        ? ogreOverride
        : zilorthaActive
          ? (characteristics.power !== null && damage > 0 && damage >= characteristics.power)
          : (characteristics.toughness !== null && damage >= characteristics.toughness)
      const hasZeroToughness = characteristics.toughness !== null && characteristics.toughness <= 0
      const hasDeathtouchDamage = card.deathtouchDamageMarked === true
      const indestructible = characteristics.keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'indestructible')
      if (!indestructible && !hasZeroToughness && (hasLethalDamage || hasDeathtouchDamage)) {
        if (characteristics.replaceDestroyRemovePlusOneAndHeal === true
          && Number.isSafeInteger(card.plusOneCounters) && card.plusOneCounters > 0) continue
        if (findUmbraArmorAura(seats, turnState, card.id)) continue
        const hasRegen = card.runeswordPreventRegenerationUntilTurnNumber !== turnState.turnNumber
          && !characteristics.keywords.some((keyword) => keyword.toLocaleLowerCase('en') === "can't be regenerated")
          && ((Number.isSafeInteger(card.regenerationShields) && card.regenerationShields > 0) || card.regenerationShield === true)
        if (hasRegen) continue
      }
      const dies = hasZeroToughness || ((hasLethalDamage || hasDeathtouchDamage) && !indestructible)
      if (!dies) continue
      const pending = dyingCreatureReplacementChoice(seats, turnState, card, seat)
      if (pending) {
        choices.push({ eventIndex: card.id, chooserSeatId: pending.chooserSeatId, options: pending.options })
      }
    }
  }
  return choices
}


export function checkPermanentStateBasedActions({
  seats,
  turnState,
  events,
  destroyedCards,
  umbraArmorAuraIds,
}) {
  let changed = false
    // RV42: the world rule (704.5k): of two or more world permanents, only the one that has been a world permanent for the
    // shortest time stays; permanents that became world permanents at the same time are all put into the graveyard.
    const worldPermanents = withDerivationCache(seats, turnState, () =>
      seats.flatMap((seat) => (seat.battlefieldCards ?? []).filter((card) => {
        if (card.isPhasedOut === true) return false
        const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
        return isWorldPermanent(card, characteristics.typeLine)
      })),
    )
    const worldSince = (card) => (card.worldSince?.exits === (card.battlefieldExits ?? 0) ? card.worldSince.order : undefined)
    if (worldPermanents.some((card) => worldSince(card) === undefined)) {
      const order = Math.max(0, ...worldPermanents.map((card) => worldSince(card) ?? 0)) + 1
      for (const card of worldPermanents) {
        if (worldSince(card) === undefined) card.worldSince = { order, exits: card.battlefieldExits ?? 0 }
      }
    }
    if (worldPermanents.length > 1) {
      const newest = Math.max(...worldPermanents.map(worldSince))
      const kept = worldPermanents.filter((card) => worldSince(card) === newest)
      for (const card of worldPermanents) {
        if (kept.length === 1 && card === kept[0]) continue
        const moved = movePermanentFromBattlefield(seats, turnState, card.id, 'legend-rule')
        if (!moved) continue
        if (moved.event) events.push(moved.event)
        changed = true
      }
    }
    // SG1: 714.4: a Saga with at least as many lore counters as its final
    // chapter number, and no chapter ability of it on the stack, is
    // sacrificed. Only Sagas whose chapters say so (imported, `stateBasedSacrifice`);
    // the others sacrifice in their last chapter (card-rules).
    for (const seat of seats) {
      for (const card of [...(seat.battlefieldCards ?? [])]) {
        const derived = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
        const [, subtypeLine = ''] = String(derived.typeLine ?? '').split(/\s+[—-]\s+/, 2)
        // CR 704.5s & CR 715.4: a Saga with zero chapter abilities (e.g. under Blood Moon) is not sacrificed.
        if (!/\bSaga\b/i.test(subtypeLine)
          || derived.abilitiesRemoved === true
          || derived.rulesTextAbilitiesRemoved === true
          || derived.landsAbilitiesExceptManaRemoved === true) continue
        const chapters = getCardRuleDefinition(card)?.sagaChapters
        if (!Array.isArray(chapters) || !chapters.some((entry) => entry.stateBasedSacrifice === true)) continue
        const finalChapter = Math.max(...chapters.map((entry) => entry.chapter))
        if (!(Number.isSafeInteger(card.loreCounters) && card.loreCounters >= finalChapter)) continue
        // PRE44: the chapter it entered with has triggered and is put on the stack next (714.4).
        if (card.sagaChapterUnqueued === true) continue
        // A chapter ability of it on the stack (card-rules labels them "<name> chapter <n>").
        if ((turnState.stack ?? []).some((item) => item.kind === 'triggeredAbility' && item.sourceCardId === card.id
          && /\bchapter \d+$/.test(item.label ?? ''))) continue
        const sacrificed = sacrificePermanentForRules(seats, turnState, card.id)
        if (!sacrificed) continue
        if (sacrificed.event) events.push(sacrificed.event)
        changed = true
      }
    }
    // SX5: a paired creature becomes unpaired when either creature stops being
    // a creature, leaves, or is no longer controlled by the same player (702.95e).
    for (const seat of seats) {
      for (const card of seat.battlefieldCards ?? []) {
        if (typeof card.pairedCardId !== 'string') continue
        const partnerSeat = seats.find((owner) => (owner.battlefieldCards ?? []).some((candidate) =>
          candidate.id === card.pairedCardId && candidate.pairedCardId === card.id))
        if (!partnerSeat) continue
        const partner = partnerSeat.battlefieldCards.find((candidate) => candidate.id === card.pairedCardId)
        const effects = turnState.continuousEffects ?? []
        if (partnerSeat.id === seat.id && isCreature(card, deriveCardCharacteristics(card, effects, seats, turnState))
          && isCreature(partner, deriveCardCharacteristics(partner, effects, seats, turnState))) continue
        delete card.pairedCardId
        delete partner.pairedCardId
      }
    }
    // CR 616.1: If any creature or zero-loyalty planeswalker dying in this SBA pass
    // has 2+ non-commuting replacement effects, pause SBA and ask the affected player(s).
    const prePassSnapshot = withDerivationCache(seats, turnState, () => {
      if (!turnState.pendingKeywordChoice && engineSchemas.startProcedure) {
        const sbaChoices = probeSbaDiesReplacementChoices(seats, turnState)
        if (sbaChoices.length > 0) {
          return { sbaChoices }
        }
      }
      const releaseDies = holdDiesReplacements(turnState,
        seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({ card, seat }))),
        (card, seat) => dyingCreatureReplacementInfo(seats, turnState, card, seat))
      const releaseChars = holdCharacteristics(seats, turnState, seats.flatMap((seat) => seat.battlefieldCards ?? []))
      return { sbaChoices: null, releaseDies, releaseChars }
    })
    if (prePassSnapshot.sbaChoices) {
      const sbaChoices = prePassSnapshot.sbaChoices
      startProcedure(seats, turnState, {
        kind: 'sbaDiesReplacement',
        controllerSeatId: sbaChoices[0].chooserSeatId,
        label: 'Replacement effects',
        program: [{
          op: 'orderReplacementEvents',
          choices: sbaChoices,
          context: { cardIds: sbaChoices.map((choice) => choice.eventIndex) },
        }],
      }, events)
      return { changed, breakLoop: true }
    }
    const hadPendingChoiceBeforeDeaths = Boolean(turnState.pendingKeywordChoice)
    const releaseDiesReplacements = prePassSnapshot.releaseDies
    const departedCreatureIds = []
    const zeroLoyaltyPlaneswalkers = []
    const releaseCharacteristics = prePassSnapshot.releaseChars
    for (const seat of seats) {
      if (seat.isEliminated) continue
      const battlefieldLengthBefore = seat.battlefieldCards.length
      seat.battlefieldCards = seat.battlefieldCards.filter((card) => {
        const plusOneCounters = Number.isSafeInteger(card.plusOneCounters)
          ? Math.max(0, card.plusOneCounters)
          : 0
        const minusOneCounters = Number.isSafeInteger(card.minusOneCounters)
          ? Math.max(0, card.minusOneCounters)
          : 0
        const cancelledCounters = Math.min(plusOneCounters, minusOneCounters)
        if (cancelledCounters > 0) {
          card.plusOneCounters = plusOneCounters - cancelledCounters
          card.minusOneCounters = minusOneCounters - cancelledCounters
          if (card.plusOneCounters === 0) card.showPlusOneCounters = false
          changed = true
        }
        const characteristics = heldCharacteristics(turnState, card.id) ?? deriveCardCharacteristics(
          card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        )
        const isBattlefieldCreature = isCreature(card, characteristics)
        // CR 704.5i: a planeswalker with 0 loyalty goes to graveyard even if it is also a creature.
        if (/\bPlaneswalker\b/i.test(characteristics.typeLine)) {
          // RV46R: it leaves below, once every permanent has been looked at (engine/zero-loyalty.mjs).
          if (hasZeroLoyalty(card, characteristics.typeLine)
            && !planeswalkerSurvivesZeroLoyalty(seats, turnState, seat, card, getCardRuleDefinition)) {
            zeroLoyaltyPlaneswalkers.push(card)
            changed = true
            return true
          }
          if (!isBattlefieldCreature && !/\bBattle\b/i.test(characteristics.typeLine)) return true
        }
        // CR 704.5v: a battle with 0 defense triggers defeat / leaves even if it is also a creature.
        if (/\bBattle\b/i.test(characteristics.typeLine)) {
          // TF3 (round 29): a two-faced battle's printed defense is its front face's.
          const printedDefenseText = card.defense ?? card.card_faces?.[0]?.defense
          const printedDefense = typeof printedDefenseText === 'string' && /^\d+$/.test(printedDefenseText)
            ? Number(printedDefenseText)
            : undefined
          const defense = Number.isSafeInteger(card.defenseCounters)
            ? card.defenseCounters
            : printedDefense
          if (Number.isSafeInteger(defense) && defense <= 0) {
            // TF3 (round 29): a Siege is defeated when its last defense counter goes (310.11b): its "when it's
            // defeated" ability triggers (`battle-defeated`), and it stays while that ability is waiting or on
            // the stack (704.5v); its own ability exiles it.
            const siege = !card.isToken && /\bSiege\b/.test(characteristics.typeLine)
              && (getCardRuleDefinition(card)?.triggeredAbilities ?? []).some((ability) => ability?.eventType === 'battle-defeated')
            if (siege && card.siegeDefeated !== true) {
              card.siegeDefeated = true
              card.defenseCounters = 0
              changed = true
              events.push({ type: 'battle-defeated', seatId: seat.id, controllerSeatId: seat.id, cardId: card.id, name: card.name })
              if (!isBattlefieldCreature) return true
            } else if (siege && (turnState.stack ?? []).some((object) => object.kind !== 'spell' && object.sourceCardId === card.id)) {
              card.siegeDefeatTriggerOnStack = true
              if (!isBattlefieldCreature) return true
            } else if (siege && card.siegeDefeatTriggerOnStack !== true) {
              if (!isBattlefieldCreature) return true
            } else {
              changed = true
              const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
              const owner = seats.find((item) => item.id === ownerSeatId) ?? seat
              clearCardAttachments(seats, card.id)
              turnState.continuousEffects = (turnState.continuousEffects ?? [])
                .filter((effect) => effect.targetCardId !== card.id)
              turnState.replacementEffects = (turnState.replacementEffects ?? [])
                .filter((effect) => !replacementBoundToCard(effect, card.id))
              if (!card.isToken) {
                card.ownerSeatId = owner.id
                card.defenseCounters = 0
                card.showDefenseCounters = false
                owner.exileCards ??= []
                owner.exileCards.push(card)
                owner.exileCount = owner.exileCards.length
              }
              if (!siege) events.push({
                type: 'battle-defeated',
                seatId: owner.id,
                controllerSeatId: seat.id,
                cardId: card.id,
                name: card.name,
              })
              return false
            }
          } else if (!isBattlefieldCreature) {
            return true
          }
        }
        if (!isBattlefieldCreature || awaitsEntryCopyChoice(card) || card.entryProgramPending === true) return true
        const damage = Number.isSafeInteger(card.damageMarked) ? card.damageMarked : 0
        const ogreOverride = hasLethalDamageForOgreEnforcer(seats, turnState, card, characteristics.toughness)
        const zilorthaActive = hasZilorthaPowerAsLethal(seats, turnState, seat.id, cardHasRule, hasLostAllAbilities)
        const hasLethalDamage = ogreOverride !== null
          ? ogreOverride
          : zilorthaActive
            ? (characteristics.power !== null && damage > 0 && damage >= characteristics.power)
            : (characteristics.toughness !== null && damage >= characteristics.toughness)
        const hasZeroToughness = characteristics.toughness !== null && characteristics.toughness <= 0
        const hasDeathtouchDamage = card.deathtouchDamageMarked === true
        const indestructible = characteristics.keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'indestructible')
        if (!indestructible && !hasZeroToughness && (hasLethalDamage || hasDeathtouchDamage)
          && characteristics.replaceDestroyRemovePlusOneAndHeal === true
          && Number.isSafeInteger(card.plusOneCounters) && card.plusOneCounters > 0) {
          const removed = card.plusOneCounters
          card.plusOneCounters = 0
          if (card.damageMarked > 0) {
            card.nonMarkedDamageThisTurn = (card.nonMarkedDamageTurnNumber === turnState.turnNumber
              ? (card.nonMarkedDamageThisTurn ?? 0) : 0) + card.damageMarked
            card.nonMarkedDamageTurnNumber = turnState.turnNumber
          }
          card.damageMarked = 0
          card.deathtouchDamageMarked = false
          events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType: '+1/+1', amount: removed })
          changed = true
          return true
        }
        if (!indestructible && !hasZeroToughness && (hasLethalDamage || hasDeathtouchDamage)) {
          const aura = findUmbraArmorAura(seats, turnState, card.id)
          if (aura && !umbraArmorAuraIds.has(aura.id)) {
            umbraArmorAuraIds.add(aura.id)
            if (card.damageMarked > 0) {
              card.nonMarkedDamageThisTurn = (card.nonMarkedDamageTurnNumber === turnState.turnNumber
                ? (card.nonMarkedDamageThisTurn ?? 0) : 0) + card.damageMarked
              card.nonMarkedDamageTurnNumber = turnState.turnNumber
            }
            card.damageMarked = 0
            card.deathtouchDamageMarked = false
            changed = true
            return true
          }
        }
        if (!indestructible && !hasZeroToughness && (hasLethalDamage || hasDeathtouchDamage)
          && card.runeswordPreventRegenerationUntilTurnNumber !== turnState.turnNumber
          && consumeRegenerationShield(card, turnState, seats, events)) {
          changed = true
          return true
        }
        const dies = hasZeroToughness || ((hasLethalDamage || hasDeathtouchDamage) && !indestructible)
        if (!dies) return true

        changed = true
        recordLastKnownInformation(turnState, card.id, characteristics, card, seat.id)
        const lookBack = lookBackEventFields(card)
        countBattlefieldExit(card)
        departedCreatureIds.push(card.id)
        const death = {
          seatId: seat.id,
          cardId: card.id,
          name: card.name,
          scryfallUri: card.scryfall_uri,
          typeLine: card.type_line,
          keywords: card.keywords ?? [],
          keywordValues: card.keywordValues,
          tokens: card.tokens ?? [],
          isRenowned: card.isRenowned === true,
          power: characteristics.power,
          toughness: characteristics.toughness,
          targetCreaturePower: characteristics.power,
          ownerSeatId: card.ownerSeatId ?? seat.id,
          plusOneCounters: Number.isSafeInteger(card.plusOneCounters) ? card.plusOneCounters : 0,
          minusOneCounters: Number.isSafeInteger(card.minusOneCounters) ? card.minusOneCounters : 0,
          isToken: card.isToken === true,
          blitzDeathDraw: card.blitzDeathDraw === true,
          ...(Number.isSafeInteger(card.diesExileAndGainLife) && card.diesExileAndGainLife > 0
            ? { diesExileAndGainLife: card.diesExileAndGainLife } : {}),
          ...(card.earthbendReturnPending === true ? { earthbendReturn: true } : {}),
          ravenousXValue: card.ravenousXValue,
          myriadTokenTurnNumber: card.myriadTokenTurnNumber,
          reason: hasZeroToughness ? 'zero-toughness' : 'lethal-damage',
          ...lookBack,
        }
        const chosen = getHeldChosenGraveyardReplacement(turnState, card.id, seats)
        let unearthed = false
        let finalityReplaced = false
        let runeswordMarked = false
        let diesInsteadInfo = null
        if (chosen !== undefined) {
          clearLeaveBattlefieldExile(card)
          delete card.exileIfWouldDieUntilTurn
          unearthed = chosen?.diesInfo?.replacedBy?.leaveExile === true
          finalityReplaced = chosen?.diesInfo?.replacedBy?.finality === true || chosen?.diesInfo?.replacedBy?.diesExiled === true
          runeswordMarked = chosen?.diesInfo?.replacedBy?.exileIfWouldDie === true
          diesInsteadInfo = !unearthed && !finalityReplaced && !runeswordMarked
            ? (chosen?.diesInfo ? structuredClone(chosen.diesInfo) : null)
            : null
        } else {
          // B18: "if it would leave the battlefield, exile it instead of putting it anywhere else".
          unearthed = card.unearthThisTurn === true || leavesBattlefieldToExile(card, seats, turnState)
          // B28: read before the marks are cleared.
          const diesExiled = exilesInsteadOfDying(card, seats, turnState)
          clearLeaveBattlefieldExile(card)
          finalityReplaced = getCounterAmount(card, 'finality') > 0 || diesExiled
          runeswordMarked = card.runeswordExileIfDiesUntilTurnNumber === turnState.turnNumber
          // RM1: a "would die" replacement from the replacement store (asked
          // while the creature and the replacement's source are on the battlefield).
          diesInsteadInfo = !unearthed && !finalityReplaced && !runeswordMarked
            && !(Number.isSafeInteger(card.exileIfWouldDieUntilTurn) && card.exileIfWouldDieUntilTurn === turnState.turnNumber)
            ? dyingCreatureReplacementInfo(seats, turnState, card, seat) : null
        }
        const diesInstead = diesInsteadInfo?.destination ?? null
        // MV1: 'libraryShuffle' goes to the library as 'libraryTop' does, then the library is shuffled.
        const toLibraryTop = diesInstead === 'libraryTop' || diesInstead === 'libraryShuffle' || diesInstead === 'libraryBottom'
        // A13: "return it to its owner's hand instead".
        const toHand = diesInstead === 'hand'
        const runeswordExiled = runeswordMarked || diesInstead === 'exile'
          // XD1: "if that creature would die this turn, exile it instead" also
          // applies when it dies to damage or 0 toughness.
          || (chosen === undefined && Number.isSafeInteger(card.exileIfWouldDieUntilTurn) && card.exileIfWouldDieUntilTurn === turnState.turnNumber)
        delete card.exileIfWouldDieUntilTurn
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
        death.hasCounters = getPermanentCounterTypes(card).length > 0
        if (attachedEquipmentCardIds.length > 0) {
          death.attachedEquipmentCardIds = attachedEquipmentCardIds
        }
        if (attachedAuraCardIds.length > 0) death.attachedAuraCardIds = attachedAuraCardIds
        noteLastAttachments(seats, turnState, card.id, death)
        // O12: the seats that controlled an Aura attached to it ("if an Aura you controlled was attached to it").
        const attachedAuraControllerSeatIds = seats.filter((battlefieldSeat) => (battlefieldSeat.battlefieldCards ?? []).some((candidate) =>
          candidate.attachedToCardId === card.id && /\bAura\b/i.test(candidate.type_line ?? ''))).map((battlefieldSeat) => battlefieldSeat.id)
        if (attachedAuraControllerSeatIds.length > 0) death.attachedAuraControllerSeatIds = attachedAuraControllerSeatIds
        const sbaAuraCounts = {}
        for (const battlefieldSeat of seats) {
          const cnt = (battlefieldSeat.battlefieldCards ?? []).filter((candidate) =>
            candidate.attachedToCardId === card.id && /\bAura\b/i.test(candidate.type_line ?? '')).length
          if (cnt > 0) sbaAuraCounts[battlefieldSeat.id] = cnt
        }
        if (Object.keys(sbaAuraCounts).length > 0) death.attachedAuraCountsBySeat = sbaAuraCounts
        const sbaAttackers = turnState?.attackers ?? turnState?.combat?.attackers ?? []
        const sbaBlockers = turnState?.blockers ?? turnState?.combat?.blockers ?? []
        const sbaUniqueBlockers = new Set(sbaBlockers.map((b) => b.cardId))
        const sbaWasAlone = (sbaAttackers.length === 1 && sbaAttackers[0]?.cardId === card.id)
          || (sbaUniqueBlockers.size === 1 && sbaUniqueBlockers.has(card.id))
        clearCardAttachments(seats, card.id)
        // EB2: cards exiled until this creature leaves the battlefield return (610.3).
        const linkedReturns = returnCardsLinkedToLeavingSource(seats, card, turnState)
        if (linkedReturns.length > 0) death.returnedPermanentEntries = linkedReturns
        if (unearthed || finalityReplaced || runeswordExiled) {
          events.push({
            type: 'creature-exiled',
            ...death,
            destination: 'exile',
            ...(finalityReplaced ? { reason: 'finality-counter' }
              : runeswordMarked ? { reason: 'runesword' } : {}),
            ...diesReplacementEventFields(diesInsteadInfo),
          })
        } else if (toLibraryTop) {
          events.push({ type: 'permanent-left-battlefield', ...death, destination: 'library' })
        } else if (toHand) {
          events.push({ type: 'permanent-left-battlefield', ...death, destination: 'hand' })
        } else {
          destroyedCards.push(death)
          // GT3: where it went, for "put into a graveyard" triggers (they missed lethal-damage deaths).
          events.push({
            type: 'creature-died',
            ...death,
            destination: 'graveyard',
            ...(sbaWasAlone && hasDyingAloneWatcher(seats, getCardRuleDefinition) ? { wasAttackingOrBlockingAlone: true } : {}),
          })
        }
        card.isFlipped = false
        delete card.isMorphedFaceDown
        delete card.isDisguisedFaceDown
        delete card.isCloakedFaceDown
        delete card.isManifestedFaceDown
        turnState.continuousEffects = (turnState.continuousEffects ?? [])
          .filter((effect) => effect.targetCardId !== card.id)
        turnState.replacementEffects = (turnState.replacementEffects ?? [])
          .filter((effect) => !replacementBoundToCard(effect, card.id))
        if (toHand) {
          putDyingCreatureIntoHand(seats, seat, card, death.ownerSeatId)
          if (diesInsteadInfo?.replacedBy?.firestormPhoenix === true) {
            card.revealedInHand = true
            setFirestormPhoenixPlayLock(turnState, card.id, death.ownerSeatId)
          }
        } else if (!card.isToken && !unearthed && !finalityReplaced && !runeswordExiled && !toLibraryTop) {
          if (!shouldKeepCountersOnMove(card, 'graveyard', cardHasRule)) {
            card.plusOneCounters = 0
            card.minusOneCounters = 0
            delete card.shieldCounters
            delete card.shadowCounters
            delete card.depletionCounters
            delete card.luckCounters
            delete card.finalityCounters
            card.showPlusOneCounters = false
          }
          delete card.landGrantedFirebendingUntilEndOfTurn
          delete card.landGrantedTreasureTriggerTurnNumber
          card.isRenowned = false
          card.isMonstrous = false
          card.isFlipped = false
          delete card.isMorphedFaceDown
          delete card.isDisguisedFaceDown
          delete card.isCloakedFaceDown
          delete card.isManifestedFaceDown
          delete card.blitzDeathDraw
          delete card.diesExileAndGainLife
          delete card.sacrificeAtNextCleanup
          delete card.blitzSacrificeTurnNumber
          delete card.blitzHasteUntilTurnEnd
          delete card.dashHasteUntilTurnEnd
          delete card.riotHasteUntilTurnEnd
          card.ownerSeatId = death.ownerSeatId
          const owner = seats.find((item) => item.id === death.ownerSeatId) ?? seat
          owner.graveyardCards ??= []
          const mutatedCards = getMergedPermanentComponents(card)
          for (const mutatedCard of mutatedCards) {
            delete mutatedCard.mutateStack
            delete mutatedCard.augmentStack
            mutatedCard.ownerSeatId = Number.isSafeInteger(mutatedCard.ownerSeatId)
              ? mutatedCard.ownerSeatId
              : owner.id
            mutatedCard.plusOneCounters = 0
            mutatedCard.minusOneCounters = 0
            mutatedCard.damageMarked = 0
            if (mutatedCard.deathtouchDamageMarked) mutatedCard.deathtouchDamageMarked = false
            delete mutatedCard.earthbendReturnPending
            mutatedCard.isFlipped = false
            const componentOwner = seats.find((item) => item.id === mutatedCard.ownerSeatId) ?? owner
            putCardIntoGraveyard(componentOwner, mutatedCard, { from: 'battlefield', seats, turnState })
          }
          restoreAwakenedLandCharacteristics(card)
          owner.graveyardCount = owner.graveyardCards.length
        } else if (!card.isToken && toLibraryTop) {
          // RM1: on top of its owner's library (the end of mainDeck), as a new object.
          const owner = seats.find((item) => item.id === death.ownerSeatId) ?? seat
          card.ownerSeatId = owner.id
          card.plusOneCounters = 0
          card.minusOneCounters = 0
          card.damageMarked = 0
          owner.mainDeck ??= []
          if (diesInstead === 'libraryBottom') owner.mainDeck.unshift(card)
          else owner.mainDeck.push(card)
          owner.deckCount = owner.mainDeck.length
          if (diesInstead === 'libraryShuffle') shuffleLibrary(owner)
        } else if (!card.isToken) {
          delete card.earthbendReturnPending
          bumpExileGen(card)
          const owner = seats.find((item) => item.id === death.ownerSeatId) ?? seat
          owner.exileCards ??= []
          owner.exileCards.push(card)
          owner.exileCount = owner.exileCards.length
          if (diesInstead === 'exile') {
            applyDiesExileReplacement(card, diesInsteadInfo.replacedBy, turnState, owner.id)
            if (Number.isSafeInteger(diesInsteadInfo?.replacedBy?.darknessCrystalSeatId)) {
              const crystalSeatId = diesInsteadInfo.replacedBy.darknessCrystalSeatId
              const lifeRes = changeLifeTotalForRules(
                seats, turnState, crystalSeatId, 2, events, {},
                { allowDecision: Boolean(engineSchemas.startProcedure) && !turnState?.pendingKeywordChoice },
              )
              if (lifeRes?.pendingReplacementOrder && engineSchemas.startProcedure && !turnState?.pendingKeywordChoice) {
                const pending = lifeRes.pendingReplacementOrder
                const targetId = pending.event?.targetSeatId ?? pending.event?.seatId ?? crystalSeatId
                startProcedure(seats, turnState, {
                  kind: 'lifeGainReplacement',
                  controllerSeatId: targetId,
                  ...(typeof diesInsteadInfo.replacedBy.sourceCardId === 'string' ? { sourceCardId: diesInsteadInfo.replacedBy.sourceCardId } : {}),
                  label: 'The Darkness Crystal',
                  program: [{ op: 'gainLife', players: { seat: targetId }, amount: Math.max(0, pending.event?.amount ?? 2), replacementOrder: pending }],
                }, events)
              }
            }
          }
        }
        // B18: "instead exile it and <program>" runs as part of the replacement (RV42: for a token too).
        if (diesInstead === 'exile') runDiesReplacementProgram(seats, turnState, diesInsteadInfo.replacedBy, card, death.power, events)
        if (card.unearthGrantedHaste) {
          card.keywords = card.keywords.filter((keyword) => keyword.toLocaleLowerCase('en') !== 'haste')
        }
        delete card.unearthGrantedHaste
        delete card.unearthThisTurn
        delete card.unearthControllerSeatId
        delete card.unearthTurnNumber
        return false
      })
      if (seat.battlefieldCards.length !== battlefieldLengthBefore && Number.isSafeInteger(seat.battlefieldCount)) {
        seat.battlefieldCount = seat.battlefieldCards.length
      }
    }
    // RV47: a permanent regenerated above changes hands now (Debt of Loyalty), not while the battlefield is being walked over.
    applyRegenerationControl(seats, turnState)
    leaveForZeroLoyalty(zeroLoyaltyPlaneswalkers, (cardId) => putPermanentIntoGraveyardForRules(seats, turnState, cardId), events)
    releaseDiesReplacements()
    releaseCharacteristics()
    // Control for as long as a creature that died remains (or is controlled) ends (611.2b).
    for (const cardId of departedCreatureIds) restoreControlLinkedPermanents(seats, cardId, true, { turnState, events })
    if (!hadPendingChoiceBeforeDeaths && turnState.pendingKeywordChoice) return { changed, breakLoop: true }
  return { changed, breakLoop: false }
}
