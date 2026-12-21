// Event bindings and instruction template resolution for triggered abilities.
// Tier 1 module — imports only ./shared.mjs within server/rules-triggers/.

import { eventExits } from './shared.mjs'
import { getDiscardEventSourceController } from '../engine/domains/zone-and-target-rules.mjs'
import { getDestroyEventMeta } from '../engine/domains/trigger-and-counter-statics.mjs'
import { noEffectProgram } from '../engine/common-programs.mjs'
import { isCreateTokensInstruction, isGainLifeInstruction } from '../../shared/program-inspect.ts'
import { milledCardIdsOf } from '../rules-state/graveyard-entries.mjs'

const EVENT_BINDINGS = {
  // The damage dealt as a bound number (`value`, 0 to 999).
  // The result of a die roll as a bound number (`value`).
  // The number of cards looked at while scrying or surveilling, as a bound number (`value`).
  eventCardsLookedAt: (event) => ({ value: Number.isSafeInteger(event.cardsLookedAt) ? event.cardsLookedAt : 0 }),
  eventDieResult: (event) => ({ value: Number.isSafeInteger(event.result) ? event.result : 0 }),
  // B3: the highest result among the dice rolled ("if any of those results was 10 or higher"); one die's modifier applies.
  eventHighestDieResult: (event) => {
    const results = (Array.isArray(event.results) && event.results.length ? event.results : [event.result]).filter(Number.isSafeInteger)
    const modifier = results.length === 1 && Number.isSafeInteger(event.modifier) ? event.modifier : 0
    return { value: results.length ? Math.max(...results) + modifier : 0 }
  },
  eventDamageValue: (event) => ({ value: Number.isSafeInteger(event.amount) && event.amount > 0 ? Math.min(event.amount, 999) : 0 }),
  // RW2: the life gained as a bound number (0 for a loss).
  eventLifeGained: (event) => ({ value: Number.isSafeInteger(event.delta) && event.delta > 0 ? Math.min(event.delta, 999) : 0 }),
  // P6.3B: the life paid as a bound number (Font of Agonies).
  eventLifePaid: (event) => ({ value: Number.isSafeInteger(event.amount) && event.amount > 0 ? Math.min(event.amount, 999) : 0 }),
  // P6.3F: whether the player won the clash (1 if won, 0 otherwise).
  eventClashWon: (event) => ({ value: event.won === true ? 1 : 0 }),
  // The finished vote's votes ({ votes: [{ seatId, choice }] }).
  eventVotes: (event) => ({ votes: structuredClone(Array.isArray(event.votes) ? event.votes.slice(0, 16) : []) }),
  // B24: "if you cast it from your hand", read from the entering event (1 when it was cast from its owner's hand, else 0).
  eventCastFromHand: (event) => ({ value: event.wasCast === true && event.castOriginZone === 'hand' ? 1 : 0 }),
  // The event card's mana value as `amount` (0 when unknown).
  eventManaValue: (event) => ({ amount: Number.isSafeInteger(event.manaValue) && event.manaValue > 0
    ? Math.min(event.manaValue, 999) : 0 }),
  // The controller of the event's source (as the event happened). For a
  // targeting event, the controller of the targeting spell or ability (R3).
  eventSourceController: (event) => {
    if (Number.isSafeInteger(event.sourceControllerSeatId)) return { seatId: event.sourceControllerSeatId }
    const tagged = getDiscardEventSourceController(event)
    if (Number.isSafeInteger(tagged)) return { seatId: tagged }
    return ['spell-targeted', 'ability-targeted'].includes(event.type) && Number.isSafeInteger(event.seatId)
      ? { seatId: event.seatId } : null
  },
  // The colors of mana spent to cast the event's spell.
  eventManaColors: (event) => ({ colors: (Array.isArray(event.manaColors) ? event.manaColors : [])
    .filter((color) => typeof color === 'string').slice(0, 6) }),
  // A7: the event's cards a mill put there (a graveyard-entry event; not a surveil's or another move's).
  eventMilledCards: (event) => (Array.isArray(event.milledCardIds) ? event.milledCardIds : milledCardIdsOf(event)).filter((cardId) => typeof cardId === 'string').slice(0, 100).map((cardId) => ({ cardId })),
  // The event's cards (for example the cards a mill put into a graveyard).
  eventCards: (event) => (Array.isArray(event.cardIds) ? event.cardIds : [])
    .filter((cardId) => typeof cardId === 'string').slice(0, 100).map((cardId) => ({ cardId })),
  // A14: the creatures a blocker blocks or a blocked creature is blocked by ("that creature" of a `creature-blocks` event).
  eventCombatCreatures: (event) => (Array.isArray(event.combatCreatureCardIds) ? event.combatCreatureCardIds : [])
    .filter((cardId) => typeof cardId === 'string').slice(0, 100).map((cardId) => ({ cardId })),
  // A13 / Round 28 review: the creatures of an attack ("those creatures": the attackers of an `attackers-declared-one-target` event).
  eventAttackers: (event) => (Array.isArray(event.attackerCardIds) ? event.attackerCardIds : [])
    .filter((cardId) => typeof cardId === 'string').slice(0, 100).map((cardId) => ({ cardId, ...eventExits(event, cardId) })),
  // The event's player: who drew, cast, activated or discarded, or the active
  // player of a step (R4).
  eventPlayer: (event) => Number.isSafeInteger(event.seatId) ? { seatId: event.seatId } : null,
  // B23: the player who controlled the permanent before a control change.
  eventPreviousController: (event) => Number.isSafeInteger(event.previousSeatId) ? { seatId: event.previousSeatId } : null,
  // The defending player of an attack (a planeswalker's or battle's controller or protector).
  eventDefendingPlayer: (event) => Number.isSafeInteger(event.defenderSeatId) ? { seatId: event.defenderSeatId } : null,
  // A damage event's source and damaged permanent, and that permanent's controller (R5).
  eventSourceCard: (event) => typeof event.sourceCardId === 'string' ? { cardId: event.sourceCardId, ...eventExits(event, event.sourceCardId) } : null,
  eventTargetCard: (event) => typeof event.targetCardId === 'string' ? { cardId: event.targetCardId, ...eventExits(event, event.targetCardId) } : null,
  // EY1: the player damage was dealt to.
  eventTargetPlayer: (event) => Number.isSafeInteger(event.targetSeatId) ? { seatId: event.targetSeatId } : null,
  // P6.3E: defending player of an attack/unblocked event (Gollum, Celestial Toymaker, Stromgald Spy).
  eventDefenderSeat: (event) => Number.isSafeInteger(event.defenderSeatId ?? event.targetSeatId)
    ? { seatId: event.defenderSeatId ?? event.targetSeatId } : null,
  eventTargetController: (event) => Number.isSafeInteger(event.targetControllerSeatId)
    ? { seatId: event.targetControllerSeatId } : null,
  // The event's card (for example the attacking or blocked creature).
  // `leftExits`: of a permanent that left, which object it was, for its last known counters and power (engine/source-object.mjs);
  // steps that act on the card itself ("return it, then put a counter on it") don't look at it.
  eventCard: (event) => {
    const cid = typeof event.cardId === 'string'
      ? event.cardId
      : (event.type === 'damage-dealt' && typeof event.sourceCardId === 'string' ? event.sourceCardId : null)
    return cid
      ? {
        cardId: cid,
        seatId: event.seatId,
        ...eventExits(event, cid),
        ...(event.leftBattlefield === true && event.cardSnapshot ? { leftExits: event.cardSnapshot.battlefieldExits ?? 0 } : {}),
      }
      : null
  },
  // The creature the trigger's source is attached to.
  eventAttachedCreature: (event) => typeof event.attachedCreatureCardId === 'string'
    ? { cardId: event.attachedCreatureCardId, ...eventExits(event, event.attachedCreatureCardId) } : null,
  // What the attacking creature is attacking: a planeswalker or battle, or a player.
  eventAttackTarget: (event) => typeof event.targetCardId === 'string' ? { cardId: event.targetCardId, ...eventExits(event, event.targetCardId) }
    : Number.isSafeInteger(event.defenderSeatId ?? event.targetSeatId)
      ? { seatId: event.defenderSeatId ?? event.targetSeatId } : null,
  // CN1: the counters of a putting by kind, [{ value: kind, amount }] (the
  // putting's, on a counters-you-put trigger; else the event's own).
  eventCountersPut: (event) => Array.isArray(event.countersPut) ? structuredClone(event.countersPut)
    : typeof event.counterType === 'string' && Number.isSafeInteger(event.amount) && event.amount > 0
      ? [{ value: event.counterType, amount: Math.min(999, event.amount) }] : null,
  // L6A: the whole batch of a "one or more" trigger: its creatures or permanents, and the players it dealt damage to.
  eventBatchCards: (event) => (Array.isArray(event.batchCardIds) ? event.batchCardIds : (typeof event.cardId === 'string' ? [event.cardId] : []))
    .filter((id) => typeof id === 'string').slice(0, 100).map((cardId) => ({ cardId, ...eventExits(event, cardId) })),
  eventBatchPlayers: (event) => (Array.isArray(event.batchSeatIds) ? event.batchSeatIds : []).map((seatId) => ({ seatId })),
  // O19: the player whose hand a returned permanent went to (its owner), a bound player.
  eventOwner: (event) => Number.isSafeInteger(event.ownerSeatId) ? { seatId: event.ownerSeatId } : null,
  // O19: the total damage of a damage batch ("the amount of damage those creatures dealt to that player"), a number for `boundNumber`.
  eventBatchDamage: (event) => ({ amount: Math.max(0, Math.min(999, Number.isSafeInteger(event.batchDamage) ? event.batchDamage : Number.isSafeInteger(event.amount) ? event.amount : 0)) }),
  // L3B: the permanents and the players a cast spell targets, as it was cast.
  eventSpellTargetPermanents: (event) => (Array.isArray(event.spellTargetPermanentIds) ? event.spellTargetPermanentIds : [])
    .filter((cardId) => typeof cardId === 'string').slice(0, 100)
    // RV42: the objects as they were targeted: one that left and came back is another object (400.7).
    .map((cardId) => ({ cardId, ...(Number.isSafeInteger(event.spellTargetExits?.[cardId]) ? { exits: event.spellTargetExits[cardId] } : {}) })),
  // RV42: what the trigger's source (an Aura or Equipment) was attached to as it left the battlefield (603.10a), or is attached to now.
  eventSourceHost: (event) => event.sourceHost ?? null,
  eventSpellTargetPlayers: (event) => (Array.isArray(event.spellTargetSeatIds) ? event.spellTargetSeatIds : [])
    .filter(Number.isSafeInteger).slice(0, 16).map((seatId) => ({ seatId })),
  // L3B: the cast spell as it was cast (its card with the spell's type line, colors and mana value), an entry
  // read with its last-known state (boundCards), so a condition can combine the spell and its targets.
  // L3D: its name as `value`, for a filter's `nameFrom` ("with the same name as that spell").
  eventSpell: (event) => {
    const card = event.stackObjectSnapshot?.cardSnapshot
    if (event.type !== 'spell-cast' || !card || typeof card !== 'object' || !Number.isSafeInteger(event.seatId)) return null
    const name = typeof event.cardName === 'string' ? event.cardName : card.name
    return [{ cardId: card.id, seatId: event.seatId, ...(typeof name === 'string' ? { value: name.slice(0, 200) } : {}), lastKnown: { ...structuredClone(card),
      ...(typeof event.spellType === 'string' ? { type_line: event.spellType } : {}),
      ...(Array.isArray(event.spellColors) ? { colors: [...event.spellColors] } : {}),
      ...(Number.isSafeInteger(event.manaValue) ? { cmc: event.manaValue } : {}) } }]
  },
  // The creatures blocking the event's creature.
  eventBlockers: (event) => (Array.isArray(event.blockerCardIds) ? event.blockerCardIds : [])
    .filter((cardId) => typeof cardId === 'string').slice(0, 100).map((cardId) => ({ cardId })),
  // A5D: number of targets of the cast spell ("with one or more targets, draw that many cards").
  eventTargetCount: (event) => ({ amount: Math.max(0, Math.min(999, Number.isSafeInteger(event.targetCount) ? event.targetCount : 0)) }),
  // P6.2A: batch count for batched delayed triggers (Basri Ket, Garruk Curse Breaker).
  eventBatchCount: (event) => ({ amount: Math.max(0, Math.min(999, Number.isSafeInteger(event.batchCount) ? event.batchCount : 1)) }),
  // P6.2A: permanent targets of a cast spell (Dack Fayden emblem).
  eventTargetedPermanents: (event) => {
    const ids = new Set([
      ...(typeof event.targetCardId === 'string' ? [event.targetCardId] : []),
      ...(Array.isArray(event.stackObjectSnapshot?.targets)
        ? event.stackObjectSnapshot.targets.map((t) => t?.cardId).filter((id) => typeof id === 'string') : []),
    ])
    return [...ids].slice(0, 100).map((cardId) => ({ cardId }))
  },
  // P6.3D: amount of mana produced by a mana ability (Tyvar the Bellicose), and queued triggered ability stack object (Aboleth Spawn / Firebender Ascension).
  eventManaAmount: (event) => ({ value: Number.isSafeInteger(event.amount) && event.amount > 0 ? Math.min(event.amount, 999) : 0 }),
  eventTriggeredStackObject: (event) => typeof event.triggeredStackObjectId === 'string'
    ? { stackObjectId: event.triggeredStackObjectId, value: event.triggeredStackObjectId } : null,
  // P6.4A: event bindings for additive triggers.
  eventExploitedPower: (event) => ({ value: Number.isSafeInteger(event.exploitedPower) ? event.exploitedPower : 0 }),
  eventExploitedCard: (event) => typeof event.exploitedCardId === 'string'
    ? { cardId: event.exploitedCardId, ...eventExits(event, event.exploitedCardId) } : null,
  eventPlayerLifeAtTurnStart: (event) => ({ value: Number.isSafeInteger(event.p64aLifeAtTurnStart) ? Math.max(0, event.p64aLifeAtTurnStart) : 0 }),
  eventDiscardBatchCount: (event) => ({ value: Number.isSafeInteger(event.p64aDiscardBatchCount) ? Math.max(1, event.p64aDiscardBatchCount) : 1 }),
  eventGraveyardExileBatchCount: (event) => ({ value: Number.isSafeInteger(event.p65eGraveyardExileBatchCount) ? Math.max(1, event.p65eGraveyardExileBatchCount) : 1 }),
  eventHeroExileCount: (event) => ({ value: Number.isSafeInteger(event.p64aHeroExileCount) ? Math.max(1, event.p64aHeroExileCount) : 1 }),
  eventLifeLost: (event) => ({ value: Number.isSafeInteger(event.delta) && event.delta < 0 ? Math.min(-event.delta, 999) : 0 }),
  eventTargetedYourCreaturesOrVehiclesCount: (event) => ({ value: Number.isSafeInteger(event.p64eTargetedYourCreaturesOrVehiclesCount) ? Math.max(1, event.p64eTargetedYourCreaturesOrVehiclesCount) : 1 }),
  eventManaValueNumber: (event) => ({ value: Number.isSafeInteger(event.manaValue) && event.manaValue > 0 ? Math.min(event.manaValue, 999) : 0 }),
  eventTriggerTypeLine: (event) => ({ value: String(event.typeLine ?? '') }),
  eventSacrificedMv: (event) => ({ value: Number.isFinite(event.cmc ?? event.manaValue) ? Math.max(0, Math.floor(event.cmc ?? event.manaValue)) : 0 }),
  eventDamagedPlayerOrController: (event) => Number.isSafeInteger(event.targetSeatId ?? event.targetControllerSeatId)
    ? { seatId: event.targetSeatId ?? event.targetControllerSeatId } : null,
  eventSpellStackObjectId: (event) => typeof event.stackObjectId === 'string'
    ? { stackObjectId: event.stackObjectId, value: event.stackObjectId } : null,
  eventSpellModeCount: (event) => ({ value: Number.isSafeInteger(event.chosenModeCount) ? event.chosenModeCount : 0 }),
  eventAttachedEquipmentIds: (event) => (Array.isArray(event.attachedEquipmentCardIds) ? event.attachedEquipmentCardIds : [])
    .filter((id) => typeof id === 'string').slice(0, 50).map((cardId) => ({ cardId, ...eventExits(event, cardId) })),
  // P6.4D: event bindings for combat/aura/cast/death triggers.
  eventP64dAttackerBatchCount: (event) => ({ value: Number.isSafeInteger(event.p64dAttackerBatchCount) ? event.p64dAttackerBatchCount : (Array.isArray(event.attackerCardIds) ? event.attackerCardIds.length : 0) }),
  eventBlockerCard: (event) => typeof event.blockerCardId === 'string'
    ? { cardId: event.blockerCardId, ...eventExits(event, event.blockerCardId) } : null,
  eventP64dDyingAuraCount: (event) => ({ value: Number.isSafeInteger(event.p64dDyingAuraCount) ? event.p64dDyingAuraCount : 0 }),
  eventP64dSpellInfo: (event) => ({
    stackObjectId: event.stackObjectId ?? '',
    typeLine: event.spellType ?? event.typeLine ?? event.stackObjectSnapshot?.cardSnapshot?.type_line ?? '',
  }),
  eventP64dCombatDamageBatchCards: (event) => (Array.isArray(event.p64dDamageBatchSourceIds) ? event.p64dDamageBatchSourceIds : (typeof event.sourceCardId === 'string' ? [event.sourceCardId] : []))
    .filter((id) => typeof id === 'string').slice(0, 100).map((cardId) => ({ cardId, ...eventExits(event, cardId) })),
  eventP64dDyingTypeLine: (event) => ({ typeLine: event.typeLine ?? event.cardSnapshot?.type_line ?? '' }),
  // P6.4F: batch entering creatures from graveyard (Twilight Diviner), activation life paid (Verrak).
  eventGraveyardEnteredBatch: (event) => (Array.isArray(event.p64fGraveyardEnteredBatch) ? event.p64fGraveyardEnteredBatch : [event.cardId])
    .filter((id) => typeof id === 'string').slice(0, 50).map((cardId) => ({ cardId, ...eventExits(event, cardId) })),
  // P6.5A: event bindings for Karmic Justice, Eriette, Pure Intentions.
  eventDestroyerSeat: (event) => {
    const meta = getDestroyEventMeta(event)
    const seatId = Number.isSafeInteger(meta?.destroyerSeatId) ? meta.destroyerSeatId : event.destroyerSeatId
    return Number.isSafeInteger(seatId) ? { seatId } : null
  },
  eventAttachedAuraCard: (event) => typeof event.cardId === 'string'
    ? { cardId: event.cardId, ...eventExits(event, event.cardId) } : null,
  eventAttachedTargetCard: (event) => typeof event.targetCardId === 'string'
    ? { cardId: event.targetCardId, ...eventExits(event, event.targetCardId) } : null,
  eventDiscardedCards: (event) => {
    const ids = Array.isArray(event.cardIds) ? event.cardIds
      : (typeof event.cardId === 'string' ? [event.cardId] : [])
    return ids.filter((id) => typeof id === 'string').slice(0, 100).map((cardId) => ({ cardId }))
  },
  eventActivationLifePaid: (event) => ({ value: Number.isSafeInteger(event.lifePaid) && event.lifePaid > 0 ? event.lifePaid : 0 }),
  eventPlayedCardName: (event) => ({ value: String(event.cardName ?? event.name ?? event.stackObjectSnapshot?.cardSnapshot?.name ?? '') }),
  eventLeavingCounters: (event) => ({ value: event.p64fLeavingCounters ?? {} }),
  eventCardOwner: (event) => Number.isSafeInteger(event.p64fCardOwnerSeatId)
    ? { seatId: event.p64fCardOwnerSeatId } : null,
  eventAssistSeat: (event) => Number.isSafeInteger(event.assistSeatId)
    ? { seatId: event.assistSeatId } : null,
}

export function resolveEventBindings(bindings, event) {
  return Object.fromEntries(Object.entries(bindings).flatMap(([name, value]) => {
    if (typeof value !== 'string' || !EVENT_BINDINGS[value]) return [[name, value]]
    const entry = EVENT_BINDINGS[value](event)
    return entry === null ? [] : [[name, entry]]
  }))
}

export function resolveInstructionTemplate(
  instruction,
  actorSeatId,
  targetStackObjectId,
  event = {},
  targetCardId,
  targetSeatId,
  sourceCardId,
) {
  // "Add {mana}": its description (the program's `mana` data) is filled as
  // the instruction itself; a fill that becomes a choice or nothing replaces it.
  if (instruction?.type === 'effectProgram' && instruction.mana && typeof instruction.mana === 'object') {
    const { mana: _mana, ...rest } = instruction
    const filledMana = resolveInstructionTemplate({ ...rest, ...instruction.mana, type: 'manaDescription' },
      actorSeatId, targetStackObjectId, event, targetCardId, targetSeatId, sourceCardId)
    if (filledMana.type !== 'manaDescription') return filledMana
    const { type: _type, program: _program, ...fields } = filledMana
    const manaFields = Object.fromEntries(Object.keys(instruction.mana).map((key) => [key, fields[key]]))
    const restFields = Object.fromEntries(Object.keys(rest).filter((key) => key !== 'program' && key !== 'type')
      .map((key) => [key, fields[key]]))
    return { ...rest, ...restFields, mana: manaFields }
  }
  const resolved = structuredClone(instruction)
  if (resolved.type === 'effectProgram' && resolved.bindings && typeof resolved.bindings === 'object') {
    resolved.bindings = resolveEventBindings(resolved.bindings, event)
  }
  const eventPrimaryCardId = event.cardId ?? (event.type === 'damage-dealt' ? event.sourceCardId : undefined)
  if (resolved.sourceCardId === 'sourceCard') resolved.sourceCardId = sourceCardId
  if (resolved.sourceCardId === 'eventCard') resolved.sourceCardId = eventPrimaryCardId
  if (resolved.targetCardId === 'eventCard') resolved.targetCardId = eventPrimaryCardId
  if (resolved.eventCardId === 'eventCard') resolved.eventCardId = eventPrimaryCardId
  if (resolved.eventCardName === 'eventCardName') {
    const name = event.cardName ?? event.cardSnapshot?.name ?? event.stackObjectSnapshot?.cardSnapshot?.name
    if (typeof name === 'string' && name.length > 0 && name.length <= 200) resolved.eventCardName = name
  }
  if (resolved.eventCardSnapshot === 'eventCardSnapshot') {
    resolved.eventCardSnapshot = event.cardSnapshot
      ? structuredClone(event.cardSnapshot)
      : event.stackObjectSnapshot?.cardSnapshot
        ? structuredClone(event.stackObjectSnapshot.cardSnapshot)
        : undefined
  }
  if (resolved.eventSeatId === 'eventSeat') resolved.eventSeatId = event.seatId
  if (resolved.eventManaValue === 'eventManaValue') {
    resolved.eventManaValue = Number.isSafeInteger(event.manaValue) ? event.manaValue : 0
  }
  if (resolved.eventSpellNumberThisTurn === 'eventSpellNumberThisTurn') {
    resolved.eventSpellNumberThisTurn = Number.isSafeInteger(event.instantSorcerySpellNumberThisTurn)
      ? event.instantSorcerySpellNumberThisTurn : 0
  }
  if (resolved.eventSourceZone === 'eventSourceZone') {
    resolved.eventSourceZone = event.sourceZone
  }
  if (resolved.effect?.sourceCardId === 'sourceCard') resolved.effect.sourceCardId = sourceCardId
  if (resolved.sourceCardId === 'attachedCreature') {
    resolved.sourceCardId = event.attachedCreatureCardId
  }
  if (resolved.exiledWithCardId === 'sourceCard') {
    resolved.exiledWithCardId = sourceCardId
  }
  if (resolved.sourceStackObjectSnapshot === 'eventStackObjectSnapshot') {
    resolved.sourceStackObjectSnapshot = event.stackObjectSnapshot
      ? structuredClone(event.stackObjectSnapshot)
      : undefined
  }
  if (resolved.manaColors === 'eventManaColors') {
    resolved.manaColors = Array.isArray(event.manaColors) ? [...event.manaColors] : []
  }
  if (resolved.stackObjectId === 'eventStackObject') {
    resolved.stackObjectId = event.stackObjectId
  }
  if (resolved.targetStackObjectId === 'eventStackObject') {
    resolved.targetStackObjectId = event.stackObjectId
  }
  if (resolved.payerSeatId === 'eventSeat') {
    resolved.payerSeatId = event.seatId
  }
  if (resolved.attackerCardId === 'attachedCreature') {
    resolved.attackerCardId = event.attachedCreatureCardId
  }
  if (resolved.seatId === 'controller') {
    resolved.seatId = actorSeatId
  }
  if (resolved.targetSeatId === 'controller') resolved.targetSeatId = actorSeatId
  if (resolved.seatId === 'eventSeat') resolved.seatId = event.seatId
  if (resolved.eventSeatId === 'eventSeat') resolved.eventSeatId = event.seatId
  if (resolved.seatId === 'eventTargetSeat') resolved.seatId = event.targetSeatId
  if (resolved.graveyardSeatId === 'eventSeat') {
    resolved.graveyardSeatId = event.seatId
  }
  if (resolved.graveyardSeatId === 'eventTargetSeat') {
    resolved.graveyardSeatId = event.targetSeatId
  }
  if (resolved.seatId === 'eventDefenderSeat') {
    resolved.seatId = event.defenderSeatId ?? event.targetSeatId
  }
  if (resolved.chooserSeatId === 'eventTargetSeat') {
    resolved.chooserSeatId = event.targetSeatId
  }
  if (resolved.chooserSeatId === 'eventSeat') {
    resolved.chooserSeatId = event.seatId
  }
  if (resolved.chooserSeatId === 'eventDefenderSeat') {
    resolved.chooserSeatId = event.defenderSeatId ?? event.targetSeatId
  }
  if (resolved.targetSeatId === 'eventSeat') resolved.targetSeatId = event.seatId
  if (resolved.recipientSeatId === 'eventSeat') resolved.recipientSeatId = event.seatId
  if (resolved.targetSeatId === 'eventTargetSeat') resolved.targetSeatId = event.targetSeatId
  if (resolved.targetSeatId === 'eventDefenderSeat') {
    resolved.targetSeatId = event.defenderSeatId ?? event.targetSeatId
  }
  if (resolved.fallbackSeatId === 'eventSourceController') {
    resolved.fallbackSeatId = event.sourceControllerSeatId
  }
  if (resolved.damageSourceCardId === 'eventSourceCard') {
    resolved.damageSourceCardId = event.sourceCardId
  }
  if (resolved.targetSeatId === 'targetSeat' && Number.isSafeInteger(targetSeatId)) {
    resolved.targetSeatId = targetSeatId
  }
  if (resolved.amount?.kind === 'halfEventSpellXValue') {
    if (!Number.isSafeInteger(event.xValue) || event.xValue < 0) {
      resolved.amount = 0
    } else {
      resolved.amount = Math.floor(event.xValue / 2)
    }
    if (isGainLifeInstruction(resolved) && resolved.amount === 0) {
      return noEffectProgram()
    }
  }
  if (resolved.amount?.kind === 'attachedCreaturePower') {
    resolved.amount = Number.isSafeInteger(event.targetCreaturePower)
      ? Math.max(0, event.targetCreaturePower)
      : 0
    if (isGainLifeInstruction(resolved) && resolved.amount === 0) {
      return noEffectProgram()
    }
  }
  if (resolved.count?.kind === 'attachedCreaturePower') {
    resolved.count = Number.isSafeInteger(event.targetCreaturePower)
      ? Math.max(0, event.targetCreaturePower)
      : 0
    if (resolved.count === 0
      && isCreateTokensInstruction(resolved)) {
      return noEffectProgram()
    }
  }
  if (resolved.count === 'eventManaValue') {
    resolved.count = Number.isSafeInteger(event.manaValue) && event.manaValue > 0
      ? Math.min(event.manaValue, 999) : 0
    if (resolved.count === 0) return noEffectProgram()
  }
  if (resolved.amount?.kind === 'eventSpellColorCount') {
    resolved.amount = Array.isArray(event.spellColors) ? event.spellColors.length : 0
  } else if (resolved.amount === 'eventDiceResult') {
    resolved.amount = Number.isSafeInteger(event.result) && event.result > 0
      ? event.result
      : 0
  } else if (resolved.amount === 'eventExcessDamage') {
    resolved.amount = Number.isSafeInteger(event.excessDamage) && event.excessDamage > 0 ? event.excessDamage : 0
  } else if (resolved.amount === 'eventDamageAmount') {
    resolved.amount = Number.isSafeInteger(event.amount) && event.amount > 0
      ? Math.min(event.amount, 999)
      : 0
  } else if (resolved.amount === 'eventManaValue') {
    resolved.amount = Number.isSafeInteger(event.manaValue) && event.manaValue > 0
      ? Math.min(event.manaValue, 999) : 0
    if (resolved.amount === 0) return noEffectProgram()
  } else if (resolved.amount === 'eventSpellNumberThisTurn') {
    resolved.amount = Number.isSafeInteger(event.instantSorcerySpellNumberThisTurn)
      ? Math.min(event.instantSorcerySpellNumberThisTurn, 999) : 0
    if (resolved.amount === 0) return noEffectProgram()
  } else if (resolved.amount === 'eventManaSpent') {
    resolved.amount = Number.isSafeInteger(event.manaSpent) && event.manaSpent > 0
      ? Math.min(event.manaSpent, 999) : 0
    if (resolved.amount === 0) return noEffectProgram()
  } else if (resolved.amount === 'eventLifeLoss') {
    resolved.amount = Number.isSafeInteger(event.delta) && event.delta < 0
      ? Math.min(-event.delta, 999)
      : 0
  }
  if (resolved.count === 'eventLifeLoss') {
    resolved.count = Number.isSafeInteger(event.delta) && event.delta < 0
      ? Math.min(-event.delta, 100)
      : 0
  }
  if (resolved.count === 'eventLifeGain') {
    resolved.count = Number.isSafeInteger(event.delta) && event.delta > 0
      ? Math.min(event.delta, 100)
      : 0
  }
  if (resolved.count === 'eventDamageAmount') {
    resolved.count = Number.isSafeInteger(event.amount) && event.amount > 0
      ? Math.min(event.amount, 999)
      : 0
    if (isCreateTokensInstruction(resolved) && resolved.count === 0) {
      return noEffectProgram()
    }
  }
  if (resolved.count === 'eventXValue') {
    resolved.count = Number.isSafeInteger(event.xValue) && event.xValue >= 0
      ? Math.min(event.xValue, 999) : 0
    if (isCreateTokensInstruction(resolved) && resolved.count === 0) return noEffectProgram()
  }
  if (resolved.amount === 'eventXValue') {
    resolved.amount = Number.isSafeInteger(event.xValue) && event.xValue >= 0
      ? Math.min(event.xValue, 999) : 0
  }
  if (resolved.repeatCount === 'eventDamageAmount') {
    resolved.repeatCount = Number.isSafeInteger(event.amount) && event.amount > 0
      ? Math.min(event.amount, 10000)
      : 0
  }
  if (resolved.damageAmount === 'eventDamageAmount') {
    resolved.damageAmount = Number.isSafeInteger(event.amount) && event.amount > 0
      ? Math.min(event.amount, 999)
      : 0
  }
  if (resolved.defendingSeatId === 'eventTargetSeat') {
    resolved.defendingSeatId = event.targetSeatId
  }
  if (resolved.defendingSeatId === 'eventDefenderSeat') {
    resolved.defendingSeatId = event.defenderSeatId
  }
  // B26: "that player controls" on a trigger of a player's step (the upkeep player).
  if (resolved.defendingSeatId === 'eventSeat') resolved.defendingSeatId = event.seatId
  if (resolved.targetSeatId === 'eventDefenderSeat') {
    resolved.targetSeatId = event.defenderSeatId
  }
  if (resolved.lifeLossSeatId === 'eventTargetSeat') {
    resolved.lifeLossSeatId = event.targetSeatId
  }
  if (resolved.maxManaValue === 'eventDamageAmount') {
    resolved.maxManaValue = Number.isSafeInteger(event.amount) && event.amount > 0
      ? Math.min(event.amount, 999)
      : 0
  }
  if (resolved.targetCardId === 'eventCard') resolved.targetCardId = event.cardId
  if (resolved.targetCardId === 'sourceCard') resolved.targetCardId = sourceCardId
  if (resolved.defendingCardId === 'eventTargetCard') {
    resolved.defendingCardId = event.targetCardId
  }
  if (resolved.targetCardId === 'attachedCreature') {
    resolved.targetCardId = event.attachedCreatureCardId
  }
  if (resolved.effect?.targetCardId === 'attachedCreature') {
    resolved.effect.targetCardId = event.attachedCreatureCardId
  }
  if (resolved.targetCardId === 'eventSourceCard') resolved.targetCardId = event.sourceCardId
  if (resolved.targetCardId === 'sourceImprintedCard') {
    resolved.targetCardId = event.sourceImprintedCardId
  }
  if (resolved.targetCardId === 'eventAttachedCreature') {
    resolved.targetCardId = event.attachedToCardId
  }
  if (resolved.equipmentCardId === 'eventCard') resolved.equipmentCardId = event.cardId
  if (resolved.sourceCardId === 'eventCard') resolved.sourceCardId = event.cardId
  if (resolved.artifactSnapshot === 'eventCardSnapshot') {
    resolved.artifactSnapshot = event.cardSnapshot ? structuredClone(event.cardSnapshot) : undefined
  }
  if (resolved.damageSourceCardId === 'eventCard') {
    resolved.damageSourceCardId = event.cardId
  }
  if (resolved.excludeCardId === 'eventCard') resolved.excludeCardId = event.cardId
  if (resolved.excludeCardId === 'eventTargetCard') resolved.excludeCardId = event.targetCardId
  if (resolved.targetControllerSeatId === 'eventTargetSeat') {
    resolved.targetControllerSeatId = event.targetSeatId
  }
  if (resolved.targetControllerSeatId === 'eventDefenderSeat') {
    resolved.targetControllerSeatId = event.defenderSeatId
  }
  if (resolved.targetControllerSeatId === 'controller') {
    resolved.targetControllerSeatId = actorSeatId
  }
  if (resolved.manaColors === 'eventManaColors') {
    resolved.manaColors = Array.isArray(event.manaColors) ? [...event.manaColors] : []
  }
  if (resolved.amount === 'eventLifeGain') {
    resolved.amount = Number.isSafeInteger(event.delta) && event.delta > 0
      ? Math.min(event.delta, 999)
      : 0
  }
  if (resolved.maxAmount === 'eventLifeGain') {
    resolved.maxAmount = Number.isSafeInteger(event.delta) && event.delta > 0
      ? Math.min(event.delta, 999)
      : 0
  }
  if (resolved.sharedCreatureTypeLine === 'eventTypeLine') {
    resolved.sharedCreatureTypeLine = event.typeLine
  }
  if (resolved.targetCardId === 'eventTargetCard') resolved.targetCardId = event.targetCardId
  if (resolved.targetCardId === 'eventOtherCard') resolved.targetCardId = event.otherCardId
  // The lands the dying source tracked (Cyclopean Tomb's mire counters).
  if (resolved.candidateCardIds === 'eventCardTrackedLandIds') {
    resolved.candidateCardIds = (event.cardSnapshot?.cyclopeanTombTrackedLandIds ?? [])
      .filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 64).slice(0, 100)
  }
  if (resolved.candidateCardIds === 'eventCombatCreatureCardIds') {
    resolved.candidateCardIds = Array.isArray(event.combatCreatureCardIds)
      ? [...event.combatCreatureCardIds]
      : [event.otherCardId].filter((cardId) => typeof cardId === 'string')
  }
  if (resolved.effect?.targetCardId === 'eventCard') {
    resolved.effect.targetCardId = event.cardId
  }
  if (resolved.effect?.targetCardId === 'sourceCard') {
    resolved.effect.targetCardId = sourceCardId
  }
  if (resolved.effect?.targetCardId === 'eventTargetCard') {
    resolved.effect.targetCardId = event.targetCardId
  }
  if (resolved.effect?.targetCardId === 'eventOtherCard') {
    resolved.effect.targetCardId = event.otherCardId
  }
  if (resolved.attachTargetCardId === 'eventCard') resolved.attachTargetCardId = event.cardId
  if (resolved.sourceCardId === 'eventSourceCard') resolved.sourceCardId = event.sourceCardId
  if (resolved.secondTargetCardId === 'eventCard') resolved.secondTargetCardId = event.cardId
  if (resolved.firstTargetCardId === 'eventCard') resolved.firstTargetCardId = event.cardId
  if (resolved.secondTargetCardId === 'targetCard' && targetCardId !== undefined) {
    resolved.secondTargetCardId = targetCardId
  }
  if (resolved.firstTargetCardId === 'targetCard' && targetCardId !== undefined) {
    resolved.firstTargetCardId = targetCardId
  }
  if (resolved.manaValueMatchCardId === 'eventCard') {
    resolved.manaValueMatchCardId = event.cardId
  }
  if (resolved.color === 'eventManaColor') {
    const candidateColors = [...new Set(event.manaColors ?? [])]
      .filter((color) => ['white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color))
    if (candidateColors.length === 0) return noEffectProgram()
    if (candidateColors.length > 1) {
      const chooser = Number.isSafeInteger(resolved.seatId) ? { seat: resolved.seatId } : 'you'
      return { type: 'effectProgram', program: [
        { do: 'chooseOption', chooser, bind: 'eventMana', prompt: 'Choose one of the mana types produced by that land.',
          from: { values: candidateColors.map((color) => ({ value: color,
            label: color.charAt(0).toUpperCase() + color.slice(1) })) } },
        ...candidateColors.map((color) => ({ do: 'if', condition: { chosen: 'eventMana', value: color },
          then: [{ op: 'addMana', player: chooser, color, amount: resolved.amount }] }))] }
    }
    resolved.color = candidateColors[0]
  }
  if (resolved.cardIds === 'eventCardIds') {
    resolved.cardIds = Array.isArray(event.cardIds) ? [...event.cardIds] : []
  }
  if (resolved.votes === 'eventVotes') resolved.votes = structuredClone(event.votes ?? [])
  if (resolved.targetCardId === 'targetCard') {
    if (targetCardId !== undefined) resolved.targetCardId = targetCardId
    else {
      delete resolved.targetCardId
      resolved.targetSeatId = targetSeatId
    }
  }
  if (resolved.targetStackObjectId === 'targetStackObject') {
    resolved.targetStackObjectId = targetStackObjectId
  }
  if (resolved.comparisonCardId === 'targetCard' && targetCardId !== undefined) {
    resolved.comparisonCardId = targetCardId
  }
  if (resolved.effect?.targetCardId === 'targetCard' && targetCardId !== undefined) {
    resolved.effect.targetCardId = targetCardId
  }
  if (resolved.effect?.targetCardId === 'eventCard') resolved.effect.targetCardId = event.cardId
  if (resolved.effect?.targetCardId === 'eventTargetCard') resolved.effect.targetCardId = event.targetCardId
  if (resolved.condition?.excludeCardId === 'eventCard') {
    resolved.condition.excludeCardId = event.cardId
  }
  if (resolved.stackObjectId === 'targetSpell') resolved.stackObjectId = targetStackObjectId
  if (Array.isArray(resolved.targets)) {
    for (const t of resolved.targets) {
      if (!t || typeof t !== 'object') continue
      if (t.requireControllerSeatId === 'eventDamagedPlayerOrController') {
        const seatId = event.targetSeatId ?? event.targetControllerSeatId
        if (Number.isSafeInteger(seatId)) t.requireControllerSeatId = seatId
      }
      if (t.excludeEventController === true && Number.isSafeInteger(event.seatId)) {
        t.excludeSeatId = event.seatId
      }
      if (t.requireAttackingDefenderFromEvent === true && Number.isSafeInteger(event.defenderSeatId ?? event.targetSeatId)) {
        t.requireAttackingDefenderSeatId = event.defenderSeatId ?? event.targetSeatId
      }
      if (t.requireSameNameAsEventCard === true) {
        const name = event.cardName ?? event.cardSnapshot?.name ?? event.stackObjectSnapshot?.cardSnapshot?.name
        if (typeof name === 'string' && name.length > 0) t.requireExactCardName = name
      }
      if (t.excludeEventCard === true && typeof event.cardId === 'string') {
        t.excludeCardId = event.cardId
      }
      if (t.requireManaValueLessThanEventCard === true) {
        const mv = Number.isSafeInteger(event.manaValue) ? event.manaValue
          : Number.isSafeInteger(event.cmc) ? event.cmc
            : Number.isSafeInteger(event.cardSnapshot?.cmc) ? event.cardSnapshot.cmc
              : Number.isSafeInteger(event.lastKnownObject?.cmc) ? event.lastKnownObject.cmc
                : Number.isSafeInteger(event.card?.cmc) ? event.card.cmc : 0
        t.requireManaValueAtMost = mv - 1
      }
      if (t.requireManaValueAtMostEventCounters === true) {
        const cnt = Number.isSafeInteger(event.p65bCounterTotal) ? event.p65bCounterTotal : 0
        t.requireManaValueAtMost = cnt
      }
    }
  }
  return resolved
}
