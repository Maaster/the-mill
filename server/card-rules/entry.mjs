import { setPrepared, syncPreparedCopies } from '../faces/prepared.mjs'
import { addCopyLayer } from './card-copy.mjs'
import { upFaceValues } from '../engine/copy-exceptions.mjs'
import { applyP63eEntryReplacements } from '../engine/domains/zone-and-target-rules.mjs'
import { applyP64fEntryReplacements } from '../engine/domains/choices-and-players.mjs'
import { shuffleCards } from '../table/library-actions.mjs'
import { applyRemoveAllBattlefieldCountersOnEntry } from '../engine/counter-helpers.mjs'
import { enteringPermanentLostEntryAbilities } from '../engine/entering-characteristics.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getKeywordValue,
  isCreature,
} from '../rules-characteristics.mjs'
import {
  applyEntryCounterList,
  applyStaticEntryCountersOnEvents,
  enteredWithFromGraveyard,
  enteredWithOrAfter,
} from '../engine/entry-counters.mjs'
import { entersTappedByPlayerEffect, entersUntappedByStatic } from '../engine/land-entries.mjs'
import {
  cardHasRule,
  getCardLandRulesDefinitions,
  getCardRuleDefinition,
  getCardRuleStatics,
  getCardSpell,
  getCardTriggers,
  getCopiedTriggers,
} from './surfaces.mjs'
import { doesOrbOfDreamsApply, entersTappedByStatic } from './statics.mjs'
import { getCardActivatedAbilityDefinition } from './activated.mjs'

export function applyPermanentsEnterTapped(seats, events, turnState = null) {
  applyP63eEntryReplacements(seats, turnState, events, {
    findBattlefieldCard,
    deriveCardCharacteristics,
    isCreature,
    getCardSpell,
    cardHasRule,
    getCardRuleDefinition,
    getCardRuleStatics,
    getCardActivatedAbilityDefinition,
    getCardLandRulesDefinitions,
    getCardTriggers,
    getCopiedTriggers,
    addCopyLayer,
    upFaceValues,
  })
  applyP64fEntryReplacements(seats, turnState, events, {
    findBattlefieldCard,
    deriveCardCharacteristics,
    isCreature,
    cardHasRule,
    shuffleCards,
  })
  const enteringIds = new Set(events.filter((event) => event.type === 'permanent-entered' && event.replacedByExile !== true).map((event) => event.cardId))
  for (const event of events) {
    if (event.type !== 'permanent-entered' || event.replacedByExile === true || typeof event.cardId !== 'string') continue
    const entered = seats.flatMap((seat) => seat.battlefieldCards ?? [])
      .find((card) => card.id === event.cardId)
    if (!entered) continue
    if (turnState !== null && entersUntappedByStatic(seats, turnState, entered, enteringIds)) {
      entered.rotation = 0
      event.enteredTapped = false
      continue
    }
    if (entered.rotation === 90) continue
    // Its own "enters tapped", however it entered (a face-down permanent or one that loses abilities under CR 614.12 has none).
    const faceDown = entered.isMorphedFaceDown === true || entered.isDisguisedFaceDown === true
      || entered.isCloakedFaceDown === true || entered.isManifestedFaceDown === true
    const selfEntryLost = turnState !== null && enteringPermanentLostEntryAbilities(seats, turnState, entered, undefined, { enteringIds })
    const entersTapped = !faceDown && !selfEntryLost && getCardSpell(entered)?.permanent.entersTapped === true
      || turnState !== null && (entersTappedByStatic(seats, turnState, entered, enteringIds)
        || entersTappedByPlayerEffect(seats, turnState, entered))
    if (!entersTapped && !doesOrbOfDreamsApply(seats, event.cardId)) continue
    entered.rotation = 90
    event.enteredTapped = true
  }
  // TRK-P04 (CR 508.4 / 614.12): "If a creature you control would enter while you control an attacking creature,
  // instead it enters tapped and attacking."
  if (turnState && ['declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step)) {
    for (const event of events) {
      if (event.type !== 'permanent-entered' || event.replacedByExile === true || typeof event.cardId !== 'string') continue
      const found = findBattlefieldCard(seats, event.cardId)
      if (!found || found.seat.id !== turnState.activeSeatId) continue
      const { card: entered, seat } = found
      if ((turnState.attackers ?? []).some((attack) => attack.cardId === entered.id)) continue
      const chars = deriveCardCharacteristics(entered, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(entered, chars)) continue
      const hasReplacement = (seat.battlefieldCards ?? []).some((source) =>
        !enteringIds.has(source.id)
        && cardHasRule(source, 'creaturesEnterTappedAndAttackingWhileAttacking', seats, turnState) === true)
      if (!hasReplacement) continue
      const controlledAttackers = (turnState.attackers ?? []).filter((attack) =>
        attack.cardId !== entered.id && findBattlefieldCard(seats, attack.cardId)?.seat?.id === seat.id)
      if (controlledAttackers.length === 0) continue
      const liveOpponents = seats.filter((s) => s.id !== seat.id && s.resumeToken && !s.isEliminated)
      const preferredDefender = controlledAttackers
        .map((a) => a.defenderSeatId)
        .find((id) => liveOpponents.some((o) => o.id === id))
        ?? liveOpponents[0]?.id
      if (!Number.isSafeInteger(preferredDefender)) continue
      entered.rotation = 90
      event.enteredTapped = true
      turnState.attackers ??= []
      turnState.attackers.push({ cardId: entered.id, defenderSeatId: preferredDefender })
    }
  }
  applyEntryCountersOnOtherEntries(seats, events, turnState)
  applyStaticEntryCountersOnEvents(seats, turnState, events)
  // MF3: "enters prepared", however it entered.
  if (turnState) {
    for (const event of events) {
      if (event.type !== 'permanent-entered' || typeof event.cardId !== 'string') continue
      const entered = seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === event.cardId)
      if (entered && getCardSpell(entered)?.permanent.entersPrepared === true) {
        setPrepared(turnState, entered, true, entered.id)
        syncPreparedCopies(seats, turnState)
      }
    }
  }
}

// "Enters with N counters" however the permanent enters (614.1c): a cast
// permanent spell gets them as it resolves (rules-instructions); any other
// entry (returned from a graveyard, put onto the battlefield) gets the fixed
// amounts here. X is 0 when it wasn't cast (EC1).
function applyEntryCountersOnOtherEntries(seats, events, turnState = null) {
  const allEnteringIds = new Set(events.filter((e) => e.type === 'permanent-entered' && typeof e.cardId === 'string').map((e) => e.cardId))
  for (const event of events) {
    if (event.type !== 'permanent-entered' || event.wasCast === true || typeof event.cardId !== 'string'
      || event.entryCountersApplied === true) continue
    const controller = seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === event.cardId))
    const entered = controller?.battlefieldCards.find((card) => card.id === event.cardId)
    // RV44: a token copy enters with them too (707.2).
    if (!entered || entered.isMorphedFaceDown === true || entered.isManifestedFaceDown === true
      || entered.isDisguisedFaceDown === true || entered.isCloakedFaceDown === true) continue
    if (turnState && enteringPermanentLostEntryAbilities(seats, turnState, entered, controller.id, { enteringIds: allEnteringIds })) {
      event.entryCountersApplied = true
      continue
    }
    const spellPermanent = getCardSpell(entered)?.permanent
    if (spellPermanent?.entryRemoveAllCounters?.counterType) {
      event.entryCountersApplied = true
      events.push(...applyRemoveAllBattlefieldCountersOnEntry(
        seats, turnState, controller, entered, spellPermanent.entryRemoveAllCounters.counterType, allEnteringIds,
      ))
    }
    const modularAmount = spellPermanent?.modular ?? getKeywordValue(entered, 'Modular') ?? 0
    const entryCounters = [
      ...(Array.isArray(spellPermanent?.entryCounters) ? spellPermanent.entryCounters : []),
      ...(Number.isSafeInteger(modularAmount) && modularAmount > 0
        ? [{ counterType: '+1/+1', amount: modularAmount }]
        : []),
    ]
    if (entryCounters.length === 0) continue
    event.entryCountersApplied = true
    // RV36: "As this enters, choose an opponent. It enters with a counter for each creature that player controls": the choice comes first
    // (the entry choice asks for it; recordEntryChoice then applies the counters).
    const asksForOpponent = (getCardSpell(entered)?.effect ?? []).some((instruction) => instruction?.type === 'effectProgram'
      && instruction.program?.some((step) => step.op === 'recordEntryChoice' && step.field === 'chosenOpponentSeatId'))
    if (asksForOpponent && entryCounters.some((entry) => entry.count !== undefined) && (entered.battlefieldExits > 0 || entered.chosenOpponentSeatId === undefined)) {
      entered.entryCountersAfterChoice = { enteringWithIds: enteredWithOrAfter(events, event) }
      continue
    }
    applyEntryCounterList(seats, turnState, controller, entered, entryCounters, enteredWithOrAfter(events, event), enteredWithFromGraveyard(events, event))
  }
}
