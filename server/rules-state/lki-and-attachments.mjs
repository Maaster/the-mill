import { clearControlEffects, endLinkedControl, exileIfDefaultControllerLeftGame, linkedControlEffects } from './control-effects.mjs'
import { noteRegenerated } from '../engine/counter-helpers.mjs'
import { clearRegenerationShields, useRememberedRegenerationShield } from '../engine/regeneration-and-cost-rules.mjs'
import { getDamageEventsThisTurn } from '../engine/damage-history.mjs'
import { clearCombatRequirements, noteCombatantLeft, removePermanentFromCombat } from '../engine/combat-restrictions.mjs'
import { noteEnteredTogether } from '../engine/entry-counters.mjs'
import { currentManaValue } from '../engine/object-characteristics.mjs'
import { phaseInPermanentGroup } from './rules-phasing.mjs'
import { putCardIntoGraveyard, holdGraveyardReplacements } from './graveyard-moves.mjs'
import {
  arePermanentsPreventedFromPhasingIn,
  isPhasedGroupLockedByControlledSource,
} from '../engine/domains/zone-and-target-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasKeyword,
  hasLostAllAbilities,
  withDerivationCache,
} from '../rules-characteristics.mjs'
import { cardHasRule, getCardSpell } from '../card-rules.mjs'
import { adjustPermanentCounter, getCounterAmount } from './rules-counters.mjs'
import { clearExileState } from '../engine/exile-and-escape-helpers.mjs'
import { replacementBoundToCard } from './effect-schemas.mjs'

// MU1: a merged permanent that left the battlefield is its component cards again
// (730.3): each goes to the same zone of its owner, whichever effect moved it. A
// token among them ceases to exist.
export function separateMergedCards(seats) {
  for (const zone of ['handCards', 'graveyardCards', 'exileCards', 'mainDeck']) {
    for (const seat of seats) {
      if (!seat[zone]?.some((card) => Array.isArray(card.mutateStack))) continue
      for (const card of seat[zone].filter((entry) => Array.isArray(entry.mutateStack))) {
        const components = card.mutateStack.map((component) => ({ ...component }))
        for (const component of components) {
          delete component.mutateStack
          delete component.mutatedCount
        }
        seat[zone].splice(seat[zone].indexOf(card), 1, ...components.filter((component) => component.id === card.id && component.isToken !== true))
        for (const component of components) {
          if (component.id === card.id || component.isToken === true) continue
          const owner = seats.find((item) => item.id === component.ownerSeatId) ?? seat
          owner[zone] ??= []
          owner[zone].push(component)
        }
      }
    }
  }
}

export function getMergedPermanentComponents(card) {
  const components = []
  const seen = new Set()
  const addComponent = (component) => {
    if (!component || typeof component.id !== 'string' || seen.has(component.id)) return
    seen.add(component.id)
    components.push(component)
    for (const augment of component.augmentStack ?? []) addComponent(augment)
  }
  for (const component of Array.isArray(card.mutateStack) ? card.mutateStack : [card]) {
    addComponent(component)
  }
  for (const augment of card.augmentStack ?? []) addComponent(augment)
  return components
}

export function clearCardAttachments(seats, cardId, moveAugmentsToGraveyard = true) {
  const champion = findBattlefieldCard(seats, cardId)?.card
  if (champion && moveAugmentsToGraveyard) {
    delete champion.specializePending
    const roots = Array.isArray(champion.mutateStack) ? [...champion.mutateStack, champion] : [champion]
    const movedAugments = new Set()
    for (const root of roots) {
      for (const augment of root.augmentStack ?? []) {
        if (movedAugments.has(augment.id)) continue
        movedAugments.add(augment.id)
        const owner = seats.find((seat) => seat.id === augment.ownerSeatId)
          ?? seats.find((seat) => seat.id === champion.ownerSeatId)
        if (!owner) continue
        putCardIntoGraveyard(owner, augment, { from: 'battlefield', seats })
      }
      delete root.augmentStack
    }
  }
  for (const seat of seats) {
    for (const card of [...(seat.battlefieldCards ?? [])]) {
      if (card.attachedToCardId === cardId && (/\bAura\b/i.test(card.type_line ?? '') || card.becameAura === true)) {
        card.invalidAuraAttachment = true
      }
      if (card.id === cardId || card.attachedToCardId === cardId) {
        if (card.id === cardId) delete card.attachedEquipmentModifiersBySourceId
        // B16: what a leaving Aura or Equipment was attached to, for its own leave trigger ("when this Aura leaves the
        // battlefield, destroy enchanted creature"; refs.mjs attachedToSource, 603.10a).
        // (Not enumerable: it stays out of the serialized state.)
        // A14: an Equipment or Aura left attached to nothing because its host left remembers that host (that object of it),
        // for "attach an Equipment that was attached to <the sacrificed source>" (not enumerable).
        if (card.id !== cardId) {
          const host = seats.flatMap((holder) => holder.battlefieldCards ?? []).find((entry) => entry.id === cardId)
          Object.defineProperty(card, 'unattachedFromCardId', { value: { cardId, exits: host?.battlefieldExits ?? 0 },
            enumerable: false, writable: true, configurable: true })
        }
        if (card.id === cardId) {
          Object.defineProperty(card, 'lastAttachedToCardId', { value: typeof card.attachedToCardId === 'string' ? card.attachedToCardId : undefined,
            enumerable: false, writable: true, configurable: true })
        }
        // AP1: an Aura attached to a player stops being attached as it leaves.
        if (card.id === cardId) delete card.attachedToSeatId
        if (card.id === cardId && card.attachedToCardId) {
          const target = findBattlefieldCard(seats, card.attachedToCardId)?.card
          if (target?.attachedEquipmentModifiersBySourceId) {
            delete target.attachedEquipmentModifiersBySourceId[card.id]
            if (Object.keys(target.attachedEquipmentModifiersBySourceId).length === 0) {
              delete target.attachedEquipmentModifiersBySourceId
            }
          }
        }
        delete card.attachedToCardId
        delete card.isBestowed
        delete card.attachedToLand
        delete card.attachedPowerBonus
        delete card.attachedToughnessBonus
        delete card.attachedBasePower
        delete card.attachedBaseToughness
        delete card.attachedBasePowerFromControllerLifeTotal
        delete card.attachedBaseToughnessFromControllerLifeTotal
        delete card.attachedGrantedKeywords
        delete card.attachedGrantedHexproofFromQualities
        delete card.attachedGrantedKeywordValues
        delete card.attachedGrantedKeywordValuesFromAttachedCreaturePower
        delete card.attachedGrantedKeywordsWhileAttacking
        delete card.attachedGrantedKeywordsWhileUntapped
        delete card.attachedGrantedKeywordsDuringYourTurn
        delete card.attachedGrantedKeywordsOutsideYourTurn
        delete card.attachedGrantedKeywordsIfLegendary
        delete card.attachedGrantedKeywordsIfCounterAtLeast
        delete card.attachedGrantedKeywordsIfControllerControlsSubtype
        delete card.attachedGrantedKeywordsIfEquipmentAttachedAtLeast
        delete card.attachedGrantedSubtypes
        delete card.attachedGrantedTypes
        delete card.attachedGrantedColors
        delete card.attachedAllCreatureTypes
        delete card.attachedDoesNotUntapWhileAttached
        delete card.attachedProtectionFromCommanderColors
        delete card.attachedOtherCommanderPowerBonus
        delete card.attachedOtherCommanderToughnessBonus
        delete card.attachedOtherCommanderGrantedKeywords
        delete card.attachedCanBlockAdditional
        delete card.attachedBecomesCreature
        delete card.attachedScaling
        delete card.attachedConditionalBonus
        delete card.attachedConditionalBonuses
        delete card.attachedCantBeBlockedByMoreThanOne
        delete card.attachedCantBeBlockedByPowerAtMost
        delete card.attachedCantBeBlockedExceptBySubtype
        delete card.attachedCantBeBlockedBySubtypes
        delete card.attachedCantBeBlockedByFlying
        delete card.attachedCantAttackController
        delete card.attachedCantBeSacrificed
        delete card.attachedDamageEqualsToughnessIfToughnessGreater
        delete card.attachedPreventsAllDamageToAttachedCreatureIfControllerHasFullParty
        delete card.attachedChooseNameAndCreatureTypeOnAttach
        delete card.attachedMustBeBlockedBySubtype
        delete card.attachedMustBeBlockedWhileAttacking
      }
      if (card.id === cardId || card.pairedCardId === cardId) delete card.pairedCardId
      if (card.id === cardId) delete card.cipherEncodedCardId
    }
  }
  const championedCardId = champion?.championedCardId
  if (typeof championedCardId !== 'string') return
  const exileOwner = seats.find((seat) => seat.exileCards?.some((card) =>
    card.id === championedCardId && card.championedByCardId === cardId))
  const exiledIndex = exileOwner?.exileCards.findIndex((card) => card.id === championedCardId) ?? -1
  if (!exileOwner || exiledIndex < 0) return
  const [returnedCard] = exileOwner.exileCards.splice(exiledIndex, 1)
  exileOwner.exileCount = exileOwner.exileCards.length
  delete returnedCard.championedByCardId
  clearExileState(returnedCard)
  returnedCard.rotation = 0
  returnedCard.isFlipped = false
  delete returnedCard.enteredTurnNumber
  exileOwner.battlefieldCards.push(returnedCard)
  delete champion.championedCardId
}

// T8: "If enchanted permanent would be destroyed, instead sacrifice this Aura and that permanent gains indestructible until end of turn".
const SACRIFICE_ARMOR = 'Sacrifice this Aura instead of destroying enchanted permanent'

const hasArmor = (characteristics) => hasKeyword(characteristics, 'Umbra armor') || hasKeyword(characteristics, SACRIFICE_ARMOR)

export function findUmbraArmorAura(seats, turnState, creatureCardId) {
  return seats.flatMap((seat) => seat.battlefieldCards ?? [])
    .find((card) => card.attachedToCardId === creatureCardId
      && /\bAura\b/i.test(card.type_line ?? '')
      && hasArmor(deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)))
}

export function destroyUmbraArmorAura(seats, turnState, auraCardId, events) {
  const aura = findBattlefieldCard(seats, auraCardId)
  if (!aura || !/\bAura\b/i.test(aura.card.type_line ?? '')
    || !hasArmor(deriveCardCharacteristics(aura.card, turnState.continuousEffects ?? [], seats, turnState))) return false
  const protectedCardId = aura.card.attachedToCardId
  const sacrificesInstead = hasKeyword(deriveCardCharacteristics(aura.card, turnState.continuousEffects ?? [], seats, turnState), SACRIFICE_ARMOR)
  clearCardAttachments(seats, aura.card.id)
  aura.seat.battlefieldCards.splice(aura.seat.battlefieldCards.indexOf(aura.card), 1)
  countBattlefieldExit(aura.card)
  turnState.continuousEffects = (turnState.continuousEffects ?? [])
    .filter((effect) => effect.targetCardId !== aura.card.id)
  turnState.replacementEffects = (turnState.replacementEffects ?? [])
    .filter((effect) => !replacementBoundToCard(effect, aura.card.id))
  if (aura.card.isToken !== true) {
    const ownerSeatId = Number.isSafeInteger(aura.card.ownerSeatId)
      ? aura.card.ownerSeatId
      : aura.seat.id
    const owner = seats.find((seat) => seat.id === ownerSeatId) ?? aura.seat
    aura.card.ownerSeatId = owner.id
    putCardIntoGraveyard(owner, aura.card, { from: 'battlefield', seats, turnState })
  }
  events.push({
    type: 'permanent-destroyed',
    seatId: aura.seat.id,
    cardId: aura.card.id,
    name: aura.card.name,
    typeLine: aura.card.type_line,
    landRulesDefinition: aura.card.landRulesDefinition,
    ownerSeatId: aura.card.ownerSeatId ?? aura.seat.id,
    isToken: aura.card.isToken === true,
    reason: 'umbra-armor',
  })
  if (sacrificesInstead && typeof protectedCardId === 'string') {
    turnState.continuousEffects = [...(turnState.continuousEffects ?? []), { id: globalThis.crypto.randomUUID(), timestamp: turnState.nextEffectTimestamp ?? 1,
      targetCardId: protectedCardId, duration: 'untilEndOfTurn', layer: 'ability', operation: { type: 'addKeyword', keyword: 'Indestructible' } }]
    turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
  }
  return true
}

// Last known information (608.2h): a permanent's power, toughness and mana
// value as it last existed on the battlefield, kept for the latest few that
// left ("gain life equal to its power" after exiling it, or for a token that
// ceased to exist). The engine's `powerOf` / `toughnessOf` / `manaValueOf`
// quantities read it once the permanent is gone. `card` keeps the permanent
// itself, so "create a token that's a copy of this creature" still copies it
// after it left (707.2 with 608.2h); the copy step drops its counters and
// status.
const LAST_KNOWN_LIMIT = 32

// GT2: how often the card left the battlefield; a granted trigger belongs to
// the object it was granted to (card-rules getCopiedTriggers).
export function countBattlefieldExit(card) {
  if (!card || typeof card !== 'object') return
  card.battlefieldExits = (Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0) + 1
  // RV42: "exile it at the beginning of the next end step" was about the object that left.
  delete card.exileAtNextEndStepTurnNumber
  // RV43: so were "return it to its owner's hand", "destroy it" and "sacrifice it" at that time.
  for (const field of Object.keys(card)) if (NEXT_END_STEP_FIELD.test(field)) delete card[field]
  delete card.entryProgramPending
  // RV45S (107.3m, 400.7): the X it was cast with belongs to the object that left.
  delete card.spellXValue
  delete card.resolvedXValue
  // RV43S: a permanent that comes back is a new object (400.7): its "once each turn" abilities may be used again. Triggers
  // that look back at the one that left still see what it had done (`leftWithTriggeredAbilityTurns`).
  if (card.triggeredAbilityTurns !== undefined) card.leftWithTriggeredAbilityTurns = card.triggeredAbilityTurns
  else delete card.leftWithTriggeredAbilityTurns
  if (card.triggeredAbilityTurnCounts !== undefined) card.leftWithTriggeredAbilityTurnCounts = card.triggeredAbilityTurnCounts
  else delete card.leftWithTriggeredAbilityTurnCounts
  for (const field of ONCE_PER_TURN_FIELDS) delete card[field]
  // RV44: so were the effects that changed its control, and the damage it had dealt ("if it hasn't dealt damage yet").
  clearControlEffects(card)
  delete card.hasDealtDamage
  // RV46R: and what combat effects required of it.
  clearCombatRequirements(card)
  // RV47: and its regeneration shields.
  clearRegenerationShields(card)
}

const ONCE_PER_TURN_FIELDS = ['triggeredAbilityTurns', 'triggeredAbilityTurnCounts', 'triggeredAbilityTurnNumber', 'activatedAbilityTurnNumbersByIndex',
  'activationCountsByIndex', 'loyaltyAbilityTurnNumber', 'loyaltyAbilityActivationTurnNumber', 'loyaltyAbilityActivationsThisTurn',
  // RV45 (B27): and its power-up and exhaust abilities, which each object activates only once.
  'powerUpUsed', 'powerUpExtraUses', 'exhaustUsedAbilityIndexes']

const NEXT_END_STEP_FIELD = /^(?:returnToOwner|destroy|destroyIfDidNotAttack|sacrifice)AtNextEndStep|^destroyIfDidNotAttack(?:ControllerSeatId|SourceCardId)$/

// RV43: a permanent that entered without being cast and whose "as this enters, <do something>" (`asEnters`) wasn't done yet is
// still entering (614.1c, 614.12): the state-based actions leave it alone. Set from the entry events before they are checked.
export function markPendingEntryPrograms(seats, events) {
  for (const event of events) {
    if (event?.type !== 'permanent-entered' || event.wasCast === true || event.enteredFaceDown === true) continue
    const card = findBattlefieldCard(seats, event.cardId)?.card
    if (!card || card.entryProgramPending === false || card.isMorphedFaceDown === true || card.isManifestedFaceDown === true
      || card.isDisguisedFaceDown === true || card.isCloakedFaceDown === true) continue
    const spell = getCardSpell(card)
    const hasAsEnters = (spell?.effect ?? []).some((instruction) => instruction?.type === 'effectProgram' && instruction.asEnters === true)
    const needsGyAuraChoice = Boolean(spell?.permanent?.enchantGraveyardCard)
      && typeof card.attachedToGraveyardCardId !== 'string'
      && typeof card.attachedToCardId !== 'string'
    if (hasAsEnters || needsGyAuraChoice) {
      card.entryProgramPending = true
    }
  }
}

// DF5: a permanent (RV44S: also a token copy of a Clone, 707.5) that may enter as a copy and whose choice wasn't
// made since it last entered (`entryCopyChoiceExits`, set when the choice is
// made) is still entering (707.9, 614.1c): the state-based actions leave it
// alone until its controller has chosen (rules-stack.mjs, startEntryCopyChoices).
export function awaitsEntryCopyChoice(card) {
  if (!card || card.entryCopyChoiceExits === (card.battlefieldExits ?? 0)) return false
  return (getCardSpell(card)?.effect ?? []).some((instruction) => instruction?.type === 'effectProgram'
    && instruction.entersAsCopyChoice === true)
}

export function recordEntryCopyChoice(card) {
  if (card && typeof card === 'object') card.entryCopyChoiceExits = card.battlefieldExits ?? 0
}

// TC1: `characteristics` keeps the derived characteristics (types, colors,
// keywords) and `controllerSeatId` its controller, so a condition can match
// the permanent as it last existed ("if that land was nonbasic").
// RV43 (603.10a, 704.3): permanents that leave together are judged as they were before any of them left: their characteristics are
// read first (`holdCharacteristics`), and what is recorded or checked for each of them until the release comes from there.
const simultaneousLeaves = new WeakMap()

export function holdCharacteristics(seats, turnState, cards) {
  if (!turnState || cards.length < 2 || simultaneousLeaves.has(turnState)) return () => {}
  return withDerivationCache(seats, turnState, () => {
    simultaneousLeaves.set(turnState, new Map(cards.map((card) => [card.id,
      deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)])))
    // RV43S: so are the replacements of where they go (614.12): a source that leaves with them still applies.
    const releaseGraveyard = holdGraveyardReplacements(seats, turnState, cards)
    return () => { simultaneousLeaves.delete(turnState); releaseGraveyard() }
  })
}

export function heldCharacteristics(turnState, cardId) {
  return turnState ? simultaneousLeaves.get(turnState)?.get(cardId) : undefined
}

export function recordLastKnownInformation(turnState, cardId, knownCharacteristics, snapshot, controllerSeatId) {
  if (typeof cardId !== 'string') return
  noteCombatantLeft(turnState, cardId)
  const characteristics = knownCharacteristics && (heldCharacteristics(turnState, cardId) ?? knownCharacteristics)
  const entries = (turnState.lastKnownInformation ?? []).filter((entry) => entry.cardId !== cardId)
  entries.push({ cardId,
    ...(Number.isSafeInteger(characteristics?.power) ? { power: characteristics.power } : {}),
    ...(Number.isSafeInteger(characteristics?.toughness) ? { toughness: characteristics.toughness } : {}),
    ...(Number.isSafeInteger(snapshot?.cmc) ? { manaValue: currentManaValue(snapshot) } : {}),
    ...(snapshot && typeof snapshot === 'object' && snapshot.id === cardId ? { card: structuredClone(snapshot) } : {}),
    ...(characteristics && typeof characteristics === 'object'
      ? { characteristics: { ...JSON.parse(JSON.stringify(characteristics)),
        // RV44: its base power and toughness too, where they differ (not enumerable on the derived characteristics).
        ...Object.fromEntries([['basePower', 'power'], ['baseToughness', 'toughness']].filter(([base, now]) =>
          Number.isSafeInteger(Number(characteristics[base] ?? NaN)) && Number(characteristics[base]) !== characteristics[now])
          .map(([base]) => [base, Number(characteristics[base])])) } } : {}),
    ...(Number.isSafeInteger(controllerSeatId) ? { controllerSeatId } : {}) })
  turnState.lastKnownInformation = entries.slice(-LAST_KNOWN_LIMIT)
}

// TC2: a spell countered while an effect resolves, as it last existed on the
// stack (608.2h: "counter target blue spell. If it was a Jace planeswalker
// spell, ..."), keyed by its stack object id.
export function recordLastKnownSpell(turnState, stackObject) {
  if (typeof stackObject?.id !== 'string' || !stackObject.cardSnapshot || typeof stackObject.cardSnapshot !== 'object') return
  const entries = (turnState.lastKnownInformation ?? []).filter((entry) => entry.cardId !== stackObject.id)
  // ED4: the whole stack object too, so a copy trigger can copy a spell that left
  // the stack (707.10: the copy uses the spell's last known information).
  entries.push({ cardId: stackObject.id, spell: structuredClone(stackObject.cardSnapshot), stackObject: structuredClone(stackObject),
    ...(Array.isArray(stackObject.paidOptionalCosts) ? { paidOptionalCosts: [...stackObject.paidOptionalCosts] } : {}),
    ...(Number.isSafeInteger(stackObject.controllerSeatId) ? { controllerSeatId: stackObject.controllerSeatId } : {}) })
  turnState.lastKnownInformation = entries.slice(-LAST_KNOWN_LIMIT)
}

// The cards exiled "until <source> leaves the battlefield" return as the
// source leaves (610.3): to the battlefield under their owners' control, or
// (EB2) to their owners' hands when they were exiled from a hand. Returns the
// entry events of the permanents that returned.
export function returnCardsLinkedToLeavingSource(seats, card, turnState = null) {
  const returnedPermanentEntries = []
  // DF2: a source its own effect exiled (with the others) is no reason to return them.
  if (card.exiledWithCardId === card.id) return returnedPermanentEntries
  if (card.returnLinkedExileOnLeave === true
    || cardHasRule(card, 'returnsLinkedExileOnLeave') === true) {
    for (const exileSeat of seats) {
      const linkedCards = (exileSeat.exileCards ?? [])
        .filter((exiledCard) => exiledCard.exiledWithCardId === card.id)
      if (linkedCards.length === 0) continue
      for (const exiledCard of linkedCards) {
        const linkedOwner = seats.find((item) =>
          item.id === (Number.isSafeInteger(exiledCard.ownerSeatId)
            ? exiledCard.ownerSeatId
            : exileSeat.id))
        if (!linkedOwner) continue
        exileSeat.exileCards.splice(exileSeat.exileCards.indexOf(exiledCard), 1)
        exileSeat.exileCount = exileSeat.exileCards.length
        const lagrellaSeatId = exiledCard.p65eLagrellaReturnControllerSeatId
        delete exiledCard.p65eLagrellaReturnControllerSeatId
        clearExileState(exiledCard)
        // EB2: a card exiled from a hand "until <this> leaves the
        // battlefield" returns to its owner's hand (610.3).
        if (exiledCard.linkedExileReturnZone === 'hand') {
          delete exiledCard.linkedExileReturnZone
          linkedOwner.handCards ??= []
          linkedOwner.handCards.push(exiledCard)
          linkedOwner.handCount = linkedOwner.handCards.length
          continue
        }
        exiledCard.rotation = 0
        exiledCard.damageMarked = 0
        exiledCard.deathtouchDamageMarked = false
        exiledCard.plusOneCounters = Number.isSafeInteger(lagrellaSeatId) && lagrellaSeatId === linkedOwner.id ? 2 : 0
        exiledCard.minusOneCounters = 0
        exiledCard.showPlusOneCounters = false
        exiledCard.isFlipped = false
        exiledCard.isTransformed = false
        linkedOwner.battlefieldCards ??= []
        linkedOwner.battlefieldCards.push(exiledCard)
        returnedPermanentEntries.push({
          type: 'permanent-entered',
          cardId: exiledCard.id,
          seatId: linkedOwner.id,
          ownerSeatId: Number.isSafeInteger(exiledCard.ownerSeatId)
            ? exiledCard.ownerSeatId
            : linkedOwner.id,
          cardName: exiledCard.name,
          scryfallUri: exiledCard.scryfall_uri,
          typeLine: exiledCard.type_line,
          keywords: exiledCard.keywords ?? [],
          sourceZone: 'exile',
        })
      }
    }
    delete card.returnLinkedExileOnLeave
  }
  // Phased-out permanents linked "until <this> leaves the battlefield" phase back in as it leaves.
  for (const holder of seats) {
    if (!Array.isArray(holder.phasedOutPermanentGroups) || holder.phasedOutPermanentGroups.length === 0) continue
    for (let index = holder.phasedOutPermanentGroups.length - 1; index >= 0; index -= 1) {
      const group = holder.phasedOutPermanentGroups[index]
      if (group?.phaseInOnlyWhenSourceLeavesCardId !== card.id) continue
      if (arePermanentsPreventedFromPhasingIn(seats, turnState, cardHasRule, hasLostAllAbilities)) continue
      if (isPhasedGroupLockedByControlledSource(seats, group)) continue
      holder.phasedOutPermanentGroups.splice(index, 1)
      // B3: reported with the returned permanents (their triggers are queued with this event's batch).
      returnedPermanentEntries.push(...phaseInPermanentGroup(seats, group))
    }
  }
  // RV46S: they return at the same time: none of them can be enchanted or copied as another enters.
  noteEnteredTogether(returnedPermanentEntries)
  return returnedPermanentEntries
}

// DF2: 610.3 for every other way a source leaves the battlefield (a return to
// the hand, a library, an Aura put into a graveyard as a state-based action,
// an activation cost): a card outside the battlefield that still carries the
// mark returns what it exiled.
export function returnCardsLinkedToDepartedSources(seats) {
  return seats.flatMap((seat) => [
    ...(seat.handCards ?? []), ...(seat.graveyardCards ?? []), ...(seat.exileCards ?? []), ...(seat.mainDeck ?? []),
    ...[seat.commanderCard, seat.partnerCommanderCard, seat.companionCard].filter((card) => card && typeof card === 'object'),
  ].filter((card) => card.returnLinkedExileOnLeave === true)
    .flatMap((card) => returnCardsLinkedToLeavingSource(seats, card)))
}

// What a leave-the-battlefield event carries so its triggers can look back
// (603.10a, LB1): the card as it last existed, and its Oracle text (to find its
// definition).
// T5G: `characteristics` (as it last existed): its type line goes into the snapshot, so that a type or subtype an effect gave it ("becomes
// a Mutant") still counts for a trigger that looks back at it.
export function lookBackEventFields(card, characteristics) {
  const cardSnapshot = structuredClone(card)
  delete cardSnapshot.all_parts
  if (Array.isArray(cardSnapshot.tokens)) {
    for (const token of cardSnapshot.tokens) {
      if (token && typeof token === 'object') delete token.all_parts
    }
  }
  if (typeof characteristics?.typeLine === 'string' && characteristics.typeLine) cardSnapshot.type_line = characteristics.typeLine
  return { leftBattlefield: true, oracleText: card.oracle_text, cardSnapshot }
}

// Untap a permanent on the battlefield; untapping a tapped one is reported as
// `permanent-became-untapped` (UT1), so "whenever this becomes untapped"
// triggers and "for as long as this remains tapped" effects see every untap.
export function untapPermanentForRules(card, controllerSeatId, events) {
  if (!card) return
  // O1A: a tapped permanent with a stun counter that would become untapped loses a stun counter instead (122.1d).
  if (card.rotation !== 0 && getCounterAmount(card, 'stun') > 0) {
    adjustPermanentCounter(card, 'stun', -1)
    return
  }
  if (card.rotation !== 0 && Array.isArray(events)) {
    events.push({ type: 'permanent-became-untapped', cardId: card.id, seatId: controllerSeatId,
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controllerSeatId,
      name: card.name, typeLine: card.type_line, keywords: card.keywords ?? [] })
  }
  card.rotation = 0
}

// The permanent goes back to the player who controlled it before: it leaves combat (506.4) and the change is reported (302.6). `at` is
// the { turnState, events } of the caller.
function returnLinkedControl(card, seat, controller, at) {
  seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
  seat.battlefieldCount = seat.battlefieldCards.length
  controller.battlefieldCards ??= []
  controller.battlefieldCards.push(card)
  controller.battlefieldCount = controller.battlefieldCards.length
  removePermanentFromCombat(at.turnState, card.id)
  at.events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: seat.id, seatId: controller.id })
}

// The source left the battlefield (`force`) or untapped: what it controls for as long as it remains (tapped) goes back.
export function restoreControlLinkedPermanents(seats, sourceCardId, force = false, at = { turnState: {}, events: [] }) {
  const source = findBattlefieldCard(seats, sourceCardId)
  if (!force && source?.card.rotation === 90) return
  endLinkedControlWhere(seats, (effect) => effect.controlLinkedSourceCardId === sourceCardId
    && (force || !source || effect.controlLinkedRequiresSourceTapped === true), at)
}

// Ends every "for as long as" control effect (control-effects.mjs) that `ends(effect, card)` names.
export function endLinkedControlWhere(seats, ends, at) {
  for (const currentSeat of seats) {
    for (const card of [...(currentSeat.battlefieldCards ?? [])]) {
      if (typeof card.controlLinkedSourceCardId !== 'string') continue
      for (const effect of linkedControlEffects(card).filter((entry) => ends(entry, card))) {
        const seat = seats.find((candidate) => (candidate.battlefieldCards ?? []).includes(card))
        const originalSeatId = endLinkedControl(card, seat.id, effect.controlLinkedSourceCardId)
        const original = seats.find((candidate) => candidate.id === originalSeatId && !candidate.isEliminated)
        if (original && original.id !== seat.id) returnLinkedControl(card, seat, original, at)
        else exileIfDefaultControllerLeftGame(seats, at.turnState, card, seat, originalSeatId, at.events)
      }
    }
  }
}

// RV36: "for as long as you control <source>": the effects end when the source comes under another player's control.
export function endControlLinkedOnSourceControlChange(seats, sourceCardId, newControllerSeatId, at) {
  // RV36: "you may play/cast cards exiled with <source>" (a play permission with the duration whileYouControlSource) belongs to whoever controls the source now.
  for (const seat of seats) {
    for (const card of seat.exileCards ?? []) {
      const permission = card.landImpulsePermission
      if (permission?.duration === 'whileYouControlSource' && permission.sourceCardId === sourceCardId) permission.controllerSeatId = newControllerSeatId
    }
  }
  endLinkedControlWhere(seats, (effect) => effect.controlLinkedSourceCardId === sourceCardId
    && effect.controlLinkedAnyController !== true && effect.controlLinkedControllerSeatId !== newControllerSeatId, at)
}

export function consumeRegenerationShield(card, turnState, seats = undefined, events = null) {
  // "<creature> can't be regenerated this turn" (EF1).
  const characteristics = seats ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState) : null
  if (characteristics && hasKeyword(characteristics, "Can't be regenerated")) return false
  // P6.4F (Bone Shaman): creatures dealt damage by a source with `damagedBySourceCantRegenerate` this turn can't be regenerated.
  if (seats && turnState) {
    const damagers = new Set([
      ...(turnState.damageSourceCardIdsByCardThisTurn?.[card.id] ?? []),
      ...getDamageEventsThisTurn(turnState)
        .filter((e) => e.targetCardId === card.id && typeof e.sourceCardId === 'string')
        .map((e) => e.sourceCardId),
    ])
    for (const srcId of damagers) {
      const srcLive = findBattlefieldCard(seats, srcId)?.card
      const srcEffects = (turnState.continuousEffects ?? []).filter((e) =>
        e.targetCardId === srcId && e.operation?.type === 'p64fDamagedBySourceCantRegenerate'
        && (e.duration !== 'untilEndOfTurn' || e.createdTurnNumber === turnState.turnNumber))
      if (srcEffects.length > 0 && (!srcLive || (srcEffects[0].targetBattlefieldExits === undefined || srcEffects[0].targetBattlefieldExits === (srcLive.battlefieldExits ?? 0)))) {
        return false
      }
    }
  }
  const shields = Number.isSafeInteger(card.regenerationShields)
    ? card.regenerationShields
    : card.regenerationShield === true ? 1 : 0
  // T8: "If this creature would be destroyed, regenerate it": a permanent regeneration (no shield is used up).
  const alwaysRegenerates = characteristics !== null && hasKeyword(characteristics, 'Regenerates when it would be destroyed')
  if (shields <= 0 && !alwaysRegenerates) return false
  // A16: a shield that remembers the ability that made it ("when it regenerates this way"): the plain ones are used first.
  if (shields > 0) useRememberedRegenerationShield(turnState, card, shields)
  if (shields > 1) card.regenerationShields = shields - 1
  else if (shields === 1) {
    delete card.regenerationShields
    delete card.regenerationShield
  }
  if (card.damageMarked > 0) {
    card.nonMarkedDamageThisTurn = (card.nonMarkedDamageTurnNumber === turnState.turnNumber
      ? (card.nonMarkedDamageThisTurn ?? 0) : 0) + card.damageMarked
    card.nonMarkedDamageTurnNumber = turnState.turnNumber
  }
  const wasUntapped = card.rotation !== 90
  card.damageMarked = 0
  card.deathtouchDamageMarked = false
  card.rotation = 90
  if (wasUntapped && Array.isArray(events)) {
    const holderSeat = seats ? findBattlefieldCard(seats, card.id)?.seat : null
    const seatId = holderSeat?.id ?? card.ownerSeatId
    events.push({
      type: 'permanent-became-tapped',
      cardId: card.id,
      ...(Number.isSafeInteger(seatId) ? { seatId } : {}),
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seatId,
      name: card.name,
      cardName: card.name,
      typeLine: card.type_line,
      keywords: card.keywords ?? [],
    })
  }
  turnState.attackers = (turnState.attackers ?? []).filter((attack) => attack.cardId !== card.id)
  turnState.blockers = (turnState.blockers ?? []).filter((block) =>
    block.cardId !== card.id && block.attackerId !== card.id)
  // A15: "if this creature regenerated this turn", "for each time it regenerated this turn".
  noteRegenerated(turnState, card)
  return true
}
