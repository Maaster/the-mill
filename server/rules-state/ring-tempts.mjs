// RG1: the Ring tempts you (701.54) and The Ring emblem.
//
// The state is kept per player, beside the other player designations (the
// monarch, the initiative) in the rules runtime state, and checked by its
// validator (rules-runtime.mjs):
//   ringLevelsBySeatId[seatId]         how many of the emblem's abilities it has (1-4);
//                                       a player with none has no emblem
//   ringBearerCardIdsBySeatId[seatId]  the player's Ring-bearer
//
// Each time the Ring tempts a player, they choose a creature they control as
// their Ring-bearer (none when they control no creature), get the emblem if
// they have none, and the emblem gains its next ability (701.54a, 701.54c).
// The event `ring-tempted` ({ seatId, cardId?: the chosen Ring-bearer, level })
// is what "whenever the Ring tempts you" reads (701.54d).
//
// The emblem's abilities, in order:
//   1. Your Ring-bearer is legendary and can't be blocked by creatures with
//      greater power (rules-characteristics.mjs, combat-legality.mjs).
//   2. Whenever your Ring-bearer attacks, draw a card, then discard a card.
//   3. Whenever your Ring-bearer becomes blocked by a creature, that creature's
//      controller sacrifices it at end of combat.
//   4. Whenever your Ring-bearer deals combat damage to a player, each opponent
//      loses 3 life.
// Abilities 2 to 4 are triggered abilities of the emblem (no source card):
// `ringEmblemTriggers` builds them for trigger queuing.
//
// A creature stops being a player's Ring-bearer when another creature becomes
// it, or when it leaves the battlefield or another player gains control of it
// (701.54a): a Ring-bearer is only counted while it is on its player's
// battlefield, and the entry is cleared once trigger queuing sees it gone.

import { RING_EMBLEM_ABILITIES, ringLevel } from '../../shared/ring-status.ts'

export { RING_EMBLEM_ABILITIES, ringLevel }

export const RING_TEMPTED_EVENT = 'ring-tempted'

const LEFT_OR_ENTERED_EVENTS = new Set([
  'creature-died', 'creature-exiled', 'permanent-destroyed', 'permanent-sacrificed', 'permanent-exiled',
  'permanent-returned', 'creature-returned', 'permanent-left-battlefield', 'permanent-put-on-library',
  'land-returned-to-owner-hand', 'permanent-entered',
])

function onSeatBattlefield(seats, seatId, cardId) {
  return seats.find((seat) => seat.id === seatId)?.battlefieldCards?.find((card) => card.id === cardId) ?? null
}

// The player's Ring-bearer, while it is on their battlefield ({ card, seat }).
export function ringBearerOf(seats, turnState, seatId) {
  const cardId = turnState?.ringBearerCardIdsBySeatId?.[seatId]
  if (typeof cardId !== 'string' || ringLevel(turnState, seatId) === 0) return null
  const card = onSeatBattlefield(seats, Number(seatId), cardId)
  return card ? { card, seat: seats.find((seat) => seat.id === Number(seatId)) } : null
}

// The seat whose Ring-bearer this permanent is (undefined if none).
// Without `seats`, only the recorded designation is read.
export function ringBearerSeatId(seats, turnState, cardId) {
  for (const [seatId, bearerId] of Object.entries(turnState?.ringBearerCardIdsBySeatId ?? {})) {
    if (bearerId !== cardId || ringLevel(turnState, seatId) === 0) continue
    if (Array.isArray(seats) && seats.length > 0 && !onSeatBattlefield(seats, Number(seatId), cardId)) continue
    return Number(seatId)
  }
  return undefined
}

// The Ring tempts this player: `bearerCardId` (a creature they control, or
// null when they control none) becomes their Ring-bearer, and their emblem
// gains its next ability.
export function temptPlayerWithRing(turnState, seatId, bearerCardId, events) {
  turnState.ringLevelsBySeatId ??= {}
  turnState.ringLevelsBySeatId[seatId] = Math.min(4, ringLevel(turnState, seatId) + 1)
  if (typeof bearerCardId === 'string') {
    turnState.ringBearerCardIdsBySeatId ??= {}
    turnState.ringBearerCardIdsBySeatId[seatId] = bearerCardId
  }
  events?.push({ type: RING_TEMPTED_EVENT, seatId, level: turnState.ringLevelsBySeatId[seatId],
    ...(typeof bearerCardId === 'string' ? { cardId: bearerCardId } : {}) })
}

// The legacy two-mark form (`ringTempted`, then `ringBearerChosen`): the
// chosen Ring-bearer is recorded on the tempt's event.
export function recordChosenRingBearer(turnState, seatId, bearerCardId, events) {
  turnState.ringBearerCardIdsBySeatId ??= {}
  turnState.ringBearerCardIdsBySeatId[seatId] = bearerCardId
  const event = [...(events ?? [])].reverse().find((item) => item.type === RING_TEMPTED_EVENT && item.seatId === seatId)
  if (event && event.cardId === undefined) event.cardId = bearerCardId
}

function emblemTrigger(seatId, eventType, filters, label, program) {
  return {
    eventType,
    ...filters,
    sourceCardId: null,
    sourceKind: 'emblem',
    controllerSeatId: seatId,
    label,
    instructions: [{ type: 'effectProgram', label, program }],
  }
}

// The emblem's triggered abilities (2 to 4) for these events, in flat trigger
// form. Also clears a Ring-bearer that has left its player's battlefield (or
// entered it anew) since it was chosen.
export function ringEmblemTriggers(seats, events = [], turnState = {}) {
  const triggers = []
  for (const [key, bearerId] of Object.entries(turnState?.ringBearerCardIdsBySeatId ?? {})) {
    const seatId = Number(key)
    const level = ringLevel(turnState, seatId)
    if (typeof bearerId !== 'string' || level === 0) continue
    const seat = seats.find((item) => item.id === seatId)
    if (!seat || seat.isEliminated) continue
    // Combat damage looks at the Ring-bearer as it dealt the damage, even if
    // it died in the same step.
    if (level >= 4 && events.some((event) => event.type === 'damage-dealt' && event.sourceCardId === bearerId)) {
      // One trigger for each player it deals combat damage to.
      triggers.push(emblemTrigger(seatId, 'damage-dealt', { filterSourceCardId: bearerId, filterPlayerDamage: true,
        filterCombatDamage: true, requiresPositiveDamage: true, requiresDamageSourceControlledByController: true },
      'The Ring: each opponent loses 3 life', [{ op: 'loseLife', players: 'opponents', amount: 3 }]))
    }
    const lastTempt = events.findLastIndex((event) => event.type === RING_TEMPTED_EVENT && event.seatId === seatId)
    const movedSinceChosen = events.some((event, index) => index > lastTempt && event.cardId === bearerId
      && (LEFT_OR_ENTERED_EVENTS.has(event.type) || event.leftBattlefield === true))
    if (movedSinceChosen || !onSeatBattlefield(seats, seatId, bearerId)) {
      delete turnState.ringBearerCardIdsBySeatId[key]
      continue
    }
    if (level >= 2) {
      triggers.push(emblemTrigger(seatId, 'creature-attacks', { filterCardId: bearerId },
        'The Ring: draw a card, then discard a card',
        [{ op: 'draw', players: 'you', amount: 1 }, { op: 'discard', player: 'you', count: 1 }]))
    }
    if (level >= 3) {
      for (const event of events) {
        if (event.type !== 'creature-becomes-blocked' || event.cardId !== bearerId) continue
        for (const blockerId of new Set(event.blockerCardIds ?? [])) {
          if (typeof blockerId !== 'string') continue
          triggers.push(emblemTrigger(seatId, 'creature-becomes-blocked', { filterCardId: bearerId },
            'The Ring: the blocking creature is sacrificed at end of combat', [{
              do: 'delayedTrigger', when: { events: ['end-of-combat-step'], card: { cardId: blockerId } },
              label: 'The Ring: sacrifice the blocking creature', expires: 'endOfTurn',
              program: [{ op: 'sacrifice', objects: { card: blockerId }, anyController: true }],
            }]))
        }
      }
    }
  }
  return triggers
}
