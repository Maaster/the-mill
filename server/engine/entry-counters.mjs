// EW1: "<Other creatures you control> enter with an additional +1/+1 counter
// on them": a static ability's `entersWithCounters` (a continuous effect with
// that operation), applied as the permanent enters (614.1c, 614.12): not from a
// source that enters at the same time. The number is counted as it enters, from
// the static's source.
import { counterAddedEvent, applySourceCopyEntryCounters, applyTurnEntryCounterGrants } from './counter-helpers.mjs'
import { buildEnteringBattlefieldContext, enteringPermanentLostEntryAbilities } from './entering-characteristics.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { deriveCardCharacteristics, evaluateSourceQuantity, findBattlefieldCard, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { adjustPermanentCounter } from '../rules-state/rules-counters.mjs'
import { manaSpentAmount } from '../rules-mana/mana-restrictions.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { getMasterChefEntryCounterBonus } from './domains/ability-grants-and-emblems.mjs'
import { randomUUID } from 'node:crypto'

const isFaceDown = (card) => ['isMorphedFaceDown', 'isDisguisedFaceDown', 'isCloakedFaceDown', 'isManifestedFaceDown']
  .some((field) => card[field] === true)

// A Saga enters with a lore counter (714.3a), a planeswalker with its printed loyalty (306.5b),
// and a Battle with defense counters equal to its printed defense (310.4b): counters that are put on it
// (122.6, so Doubling Season, Bioessence Hydra, and Solemnity apply). Returns the chapter its entry event reports.
export function placePrintedEntryCounters(seats, turnState, seat, card, events = null, enteringOpts = {}) {
  const frontTypeLine = String(card.type_line ?? '').split('//', 1)[0]
  const enteringWithIds = enteringOpts?.enteringIds ?? null
  if (/\bPlaneswalker\b/i.test(frontTypeLine) && typeof card.loyalty === 'string' && /^\d+$/.test(card.loyalty)) {
    const placed = replacedCounterAmount(seats, turnState, seat, card, 'loyalty', Number(card.loyalty), { enteringWithIds }).amount
    card.numberCounter = placed
    card.showNumberCounter = true
    if (Array.isArray(events) && placed > 0) {
      events.push(counterAddedEvent({ cardId: card.id, seatId: seat.id, counterType: 'loyalty', amount: placed }, seat.id))
    }
  }
  const printedDefense = card.defense ?? card.card_faces?.[0]?.defense
  if (/\bBattle\b/i.test(frontTypeLine) && /^\d+$/.test(String(printedDefense ?? ''))) {
    const placedDefense = replacedCounterAmount(seats, turnState, seat, card, 'defense', Number(printedDefense), { enteringWithIds }).amount
    card.defenseCounters = placedDefense
    if (Array.isArray(events) && placedDefense > 0) {
      events.push(counterAddedEvent({ cardId: card.id, seatId: seat.id, counterType: 'defense', amount: placedDefense }, seat.id))
    }
  }
  if (!/\bSaga\b/i.test(frontTypeLine)) return {}
  if (enteringPermanentLostEntryAbilities(seats, turnState, card, seat?.id, enteringOpts)) {
    card.loreCounters = 0
    return {}
  }
  card.loreCounters = replacedCounterAmount(seats, turnState, seat, card, 'lore', 1, { enteringWithIds }).amount
  if (Array.isArray(events) && card.loreCounters > 0) {
    events.push(counterAddedEvent({ cardId: card.id, seatId: seat.id, counterType: 'lore', amount: card.loreCounters }, seat.id))
  }
  return card.loreCounters > 0 ? { chapterNumber: card.loreCounters } : {}
}

// The players as they are without the permanents `cardIds` (a Set) on the battlefield,
// and with `fromGraveyardIds` (other permanents returning from graveyards at the same time) still in their owners' graveyards (CR 614.12).
function seatsBeforeSimultaneousEntry(seats, cardIds, fromGraveyardIds = new Set()) {
  if (cardIds.size === 0 && fromGraveyardIds.size === 0) return seats
  const restoredByOwner = new Map()
  if (fromGraveyardIds.size > 0) {
    for (const seat of seats) {
      for (const card of seat.battlefieldCards ?? []) {
        if (!fromGraveyardIds.has(card.id)) continue
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
        const list = restoredByOwner.get(ownerSeatId) ?? []
        list.push(card)
        restoredByOwner.set(ownerSeatId, list)
      }
    }
  }
  return seats.map((seat) => {
    const dropBf = (seat.battlefieldCards ?? []).some((entry) => cardIds.has(entry.id))
    const addGy = restoredByOwner.get(seat.id)
    if (!dropBf && !addGy) return seat
    return {
      ...seat,
      ...(dropBf ? { battlefieldCards: seat.battlefieldCards.filter((entry) => !cardIds.has(entry.id)) } : {}),
      ...(addGy ? { graveyardCards: [...(seat.graveyardCards ?? []), ...addGy] } : {}),
    }
  })
}
const seatsWithout = (seats, cardIds) => seatsBeforeSimultaneousEntry(seats, cardIds)

// Puts the counters on `card`, a permanent just put onto the battlefield under
// `controller`'s control, and returns the events.
export function applyStaticEntryCounters(seats, turnState, controller, card, enteringIds = new Set([card.id]), stackObject = null) {
  const enteringCtx = buildEnteringBattlefieldContext(seats, turnState, card, controller.id, {
    enteringIds,
    includeOwnStatics: true,
  })
  const effects = enteringCtx.effects.filter((effect) =>
    effect.operation?.type !== 'entersWithCounters' || !enteringIds.has(effect.sourceCardId))
  const events = []
  // P6.3D: Master Chef Background (commander enters with +1/+1, other creatures controlled by its controller enter with +1/+1).
  const before = seatsWithout(seats, enteringIds)
  const masterChefBonus = getMasterChefEntryCounterBonus(before, turnState, card, controller.id, {
    cardHasRule,
    hasLostAllAbilities,
  })
  if (masterChefBonus > 0) {
    const { amount: placed } = replacedCounterAmount(seats, turnState, controller, card, '+1/+1', masterChefBonus, { enteringWithIds: enteringIds })
    const added = adjustPermanentCounter(card, '+1/+1', placed)
    if (added > 0) {
      events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType: '+1/+1', amount: added }, controller.id))
    }
  }
  // P6.4C: Master Biomancer, static grantModular (Blaster), static grantBloodthirst (Twins of Discord), Savage Summoning.
  const enteredChars = deriveCardCharacteristics(card, effects, enteringCtx.seats, enteringCtx.turnState)
  const isEnteringCreature = /\bCreature\b/i.test((enteredChars.typeLine ?? card.type_line ?? '').split('//', 1)[0])
  if (isEnteringCreature) {
    let biomancerCounters = 0
    let becameMutant = false
    const ctrlBefore = before.find((s) => s.id === controller.id)
    for (const perm of ctrlBefore?.battlefieldCards ?? []) {
      if (perm.id === card.id) continue
      if (cardHasRule(perm, 'entryPlusOneEqualSourcePowerAndMutant', before, turnState) === true
        && !hasLostAllAbilities(perm, before, turnState)) {
        const permChars = deriveCardCharacteristics(perm, effects, before, turnState)
        if (Number.isSafeInteger(permChars.power) && permChars.power > 0) biomancerCounters += permChars.power
        becameMutant = true
      }
    }
    if (biomancerCounters > 0) {
      const { amount: placed } = replacedCounterAmount(seats, turnState, controller, card, '+1/+1', biomancerCounters)
      const added = adjustPermanentCounter(card, '+1/+1', placed)
      if (added > 0) {
        events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType: '+1/+1', amount: added }, controller.id))
      }
    }
    if (becameMutant && turnState) {
      turnState.continuousEffects ??= []
      const ts = turnState.nextEffectTimestamp ?? 1
      turnState.nextEffectTimestamp = ts + 1
      turnState.continuousEffects.push({
        id: randomUUID(),
        sourceCardId: card.id,
        controllerSeatId: controller.id,
        targetCardId: card.id,
        duration: 'permanent',
        layer: 'type',
        operation: { type: 'addSubtype', subtype: 'Mutant' },
        timestamp: ts,
      })
    }
    if (Number.isSafeInteger(enteredChars.grantedBloodthirst) && enteredChars.grantedBloodthirst > 0) {
      const opponentDamaged = (seats ?? []).some((s) => !s.isEliminated && s.id !== controller.id
        && (Number(turnState?.damageTakenBySeatIdThisTurn?.[s.id] ?? 0) > 0
          || (turnState?.damagedSeatIdsThisTurn ?? []).includes(s.id)))
      if (opponentDamaged) {
        const { amount: placed } = replacedCounterAmount(seats, turnState, controller, card, '+1/+1', enteredChars.grantedBloodthirst)
        const added = adjustPermanentCounter(card, '+1/+1', placed)
        if (added > 0) {
          events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType: '+1/+1', amount: added }, controller.id))
        }
      }
    }
    if (Number.isSafeInteger(card.savageSummoningCounters) && card.savageSummoningCounters > 0) {
      const bonus = card.savageSummoningCounters
      delete card.savageSummoningCounters
      const { amount: placed } = replacedCounterAmount(seats, turnState, controller, card, '+1/+1', bonus)
      const added = adjustPermanentCounter(card, '+1/+1', placed)
      if (added > 0) {
        events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType: '+1/+1', amount: added }, controller.id))
      }
    }
  }
  if (Number.isSafeInteger(enteredChars.grantedModular) && enteredChars.grantedModular > 0) {
    const { amount: placed } = replacedCounterAmount(seats, turnState, controller, card, '+1/+1', enteredChars.grantedModular)
    const added = adjustPermanentCounter(card, '+1/+1', placed)
    if (added > 0) {
      events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType: '+1/+1', amount: added }, controller.id))
    }
  }
  if (!effects.some((effect) => effect.operation?.type === 'entersWithCounters')) return events
  // Counted without the permanents that are entering ("for each Angel you already control"),
  // while projecting the entering permanent's own static abilities & entry choices (CR 614.12 / 614.12a, e.g. Metallic Mimic).
  card.__appliedStaticEntrySources ??= new Set()
  const selfExits = card.battlefieldExits ?? 0
  for (const entry of deriveCardCharacteristics(card, effects, enteringCtx.seats, enteringCtx.turnState).entersWithCounters ?? []) {
    const sourceKey = `${selfExits}:${entry.sourceCardId ?? ''}:${entry.sourceCardExits ?? ''}:${entry.counterType ?? ''}`
    if (card.__appliedStaticEntrySources.has(sourceKey)) continue
    const source = entry.sourceZone === 'graveyard'
      ? seats.find((seat) => seat.id === entry.controllerSeatId)?.graveyardCards?.find((item) => item.id === entry.sourceCardId)
      : findBattlefieldCard(seats, entry.sourceCardId)?.card
    if (!source || isFaceDown(source)) continue
    if (entry.ifCastFrom === 'notHand'
      && stackObject?.kind === 'spell' && stackObject.spellCopy !== true
      && stackObject.castOriginZone === 'hand' && stackObject.castOriginSeatId === controller.id) {
      continue
    }
    card.__appliedStaticEntrySources.add(sourceKey)
    if (entry.copySourceKinds === true) {
      events.push(...applySourceCopyEntryCounters(seats, turnState, controller, card, source))
      continue
    }
    // B4: "for each mana from a Treasure spent to cast them": the entering permanent's own spell (`card: 'entering'`).
    const placed = entry.count === undefined ? entry.amount
      : entry.count?.manaSpent !== undefined && entry.count.card === 'entering'
        ? Math.min(999, manaSpentAmount(card.castManaSpent && card.castManaSpent.exits === (card.battlefieldExits ?? 0) ? card.castManaSpent : null,
          entry.count.manaSpent))
        : Math.min(999, evaluateSourceQuantity(entry.count, before, turnState, entry.controllerSeatId, entry.sourceCardId, source))
    if (!Number.isSafeInteger(placed) || placed <= 0) continue
    // MY6: counter-placement replacements apply to the counters it enters with (122.6).
    const { amount } = replacedCounterAmount(seats, turnState, controller, card, entry.counterType, placed, { enteringWithIds: enteringIds })
    let added = 0
    if (entry.counterType === 'loyalty') {
      const current = Number.isSafeInteger(card.numberCounter) ? card.numberCounter : Number.parseInt(card.loyalty ?? '0', 10)
      if (!Number.isSafeInteger(current)) continue
      card.numberCounter = Math.min(999, current + amount)
      card.showNumberCounter = true
      added = card.numberCounter - current
    } else added = adjustPermanentCounter(card, entry.counterType, amount)
    if (added > 0) {
      events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType: entry.counterType, amount: added }, controller.id))
    }
  }
  return events
}

// RV45S: the permanents one step of an effect put onto the battlefield entered at the same time; the ones of another step of the
// same resolution entered before or after them.
export function noteEnteredTogether(events) {
  const entries = events.filter((event) => event?.type === 'permanent-entered' && event.enteredInStep === undefined)
  if (entries.length === 0) return
  // RV46S: the rounds of "return each of those cards" are one step too (engine/entry-batch.mjs).
  const step = events.find((event) => event?.type === 'permanent-entered' && event.enteredInStep !== undefined)?.enteredInStep ?? {}
  for (const event of entries) Object.defineProperty(event, 'enteredInStep', { value: step, enumerable: false, configurable: true })
}

// The permanents of these events that were not there yet when the one of `event` entered: those that entered with it or later.
export function enteredWithOrAfter(events, event) {
  const index = events.indexOf(event)
  return events.filter((other, position) => other.type === 'permanent-entered' && typeof other.cardId === 'string' && other.cardId !== event.cardId
    && (position > index || other.enteredInStep === event.enteredInStep)).map((other) => other.cardId)
}

// T2-B6 (CR 614.12): other permanents entering from a graveyard at the same time as `event` (still in their graveyards when counting).
export function enteredWithFromGraveyard(events, event) {
  const index = events.indexOf(event)
  return events.filter((other, position) => other.type === 'permanent-entered' && typeof other.cardId === 'string' && other.cardId !== event.cardId
    && other.sourceZone === 'graveyard'
    && (position > index || other.enteredInStep === event.enteredInStep)).map((other) => other.cardId)
}

// "Enters with N counters" printed on the permanent (614.1c) for a permanent that wasn't cast: the fixed amounts, and the counted ones as it enters.
// A permanent that makes a choice as it enters ("choose an opponent") gets its counters after the choice (RV36): the count can read it.
// `enteringWithIds`: the other permanents that enter at the same time, which a count doesn't see (614.12, RV45S).
export function applyEntryCounterList(seats, turnState, controller, entered, entryCounters, enteringWithIds = [], enteringFromGraveyardIds = []) {
  const enteringSet = new Set(enteringWithIds)
  if (enteringPermanentLostEntryAbilities(seats, turnState, entered, controller?.id, { enteringIds: enteringSet })) return
  const before = seatsBeforeSimultaneousEntry(seats, enteringSet, new Set(enteringFromGraveyardIds))
  for (const { counterType, amount: fixed, count, ifCostPaid, ifAttackedThisTurn, ifCastFrom, unlessCastOtherSpellColor } of entryCounters) {
    // KW5: a counted entry counter's number, as it enters.
    const amount = count === undefined ? fixed
      : Math.min(999, evaluateSourceQuantity(count, before, turnState ?? {}, controller.id, entered.id))
    // A permanent that wasn't cast wasn't kicked (KA6); a raid counter only if its controller attacked this turn (KC3).
    // B13: `ifCastFrom: 'notHand'` applies when it wasn't cast from hand (including non-cast entries).
    // B24: `ifCastFrom: 'notEscape'` and 'noManaSpent' also apply to a permanent that wasn't cast.
    if (ifCostPaid !== undefined || (ifCastFrom !== undefined && ifCastFrom !== 'notHand' && ifCastFrom !== 'notEscape' && ifCastFrom !== 'noManaSpent')) continue
    if (ifAttackedThisTurn === true && !(turnState?.attackedCreatureEntriesThisTurn ?? []).some((entry) => entry.seatId === controller.id)) continue
    // V9A: "unless you've cast another <color> spell this turn" (a permanent that wasn't cast: any spell counts).
    if (unlessCastOtherSpellColor !== undefined && (turnState?.spellsCastThisTurn ?? []).some((spell) => spell.seatId === controller.id
      && spell.cardId !== entered.id && (spell.colors ?? []).includes(unlessCastOtherSpellColor))) continue
    if (typeof counterType === 'string' && Number.isSafeInteger(amount) && amount > 0) {
      const { amount: placed } = replacedCounterAmount(seats, turnState, controller, entered, counterType, amount, { enteringWithIds: enteringSet })
      if (placed > 0) adjustPermanentCounter(entered, counterType, placed)
    }
  }
}

// The entry events already handled (the same event may be seen twice).
const APPLIED = new WeakSet()

// The same for every permanent that entered in these events without being cast
// (a cast one gets its counters as its spell resolves).
export function applyStaticEntryCountersOnEvents(seats, turnState, events) {
  if (!turnState) return
  const enteringIds = new Set(events.filter((event) => event.type === 'permanent-entered').map((event) => event.cardId))
  const added = []
  for (const event of events) {
    if (event.type !== 'permanent-entered' || event.wasCast === true || typeof event.cardId !== 'string'
      || APPLIED.has(event)) continue
    const controller = seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === event.cardId))
    if (!controller) continue
    APPLIED.add(event)
    const enteredCard = controller.battlefieldCards.find((card) => card.id === event.cardId)
    added.push(...applyStaticEntryCounters(seats, turnState, controller, enteredCard, enteringIds))
    added.push(...applyTurnEntryCounterGrants(seats, turnState, controller, enteredCard, null))
  }
  events.push(...added)
}
