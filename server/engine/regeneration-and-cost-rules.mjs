// A16 (round 47): additive engine pieces of the Round 46 follow-ups and the tightest remaining additive clusters.

// ---- Life cost per target (601.2f): "This spell costs N life more to cast for each target" — a spell's own cost increase
// `{ amount: N, life: true, perTarget: true }` (engine/costs.mjs validates it; genericCostChange leaves it out of the mana).
export function perTargetLifeCost(increases, targetCount) {
  if (!Array.isArray(increases) || !Number.isSafeInteger(targetCount) || targetCount <= 0) return 0
  return increases.reduce((sum, change) => change?.life === true && change.perTarget === true && Number.isSafeInteger(change.amount)
    ? sum + change.amount * targetCount : sum, 0)
}

// RV47: the number of different objects and players chosen as targets of a spell, from every way targets are chosen (a counted list, target
// groups, the modes' targets, pairs, single slots, awaken): one chosen for several instances of "target" is one target.
export function chosenTargetCount(lists) {
  const chosen = new Set()
  for (const target of lists.flatMap((list) => list ?? [])) {
    if (typeof target?.cardId === 'string') chosen.add(`card ${target.cardId}`)
    else if (typeof target?.stackObjectId === 'string') chosen.add(`stack ${target.stackObjectId}`)
    else if (Number.isSafeInteger(target?.seatId)) chosen.add(`player ${target.seatId}`)
  }
  return chosen.size
}

// ---- Regeneration shields that remember the ability that made them (701.19, 603.7): "Regenerate this creature. When it
// regenerates this way, ..." The `regenerate` op with `bind` gives each object one shield with an id, bound as `{ cardId: <shield id> }`
// (an id only a delayed trigger's `when.card` reads: `when: { events: ['regeneration-shield-used'], card: { binding } }`). When that
// shield is used (rules-state consumeRegenerationShield: the plain shields first, then the remembered ones, oldest first), the event
// `regeneration-shield-used` naming the shield id (and the regenerated object as `regeneratedCardId`) is queued under an enumerable
// Symbol key of turnState and handed to the next trigger check (state-based actions, the destroy op). A shield of an earlier turn is
// gone with the others at cleanup.
// `gainControl` (Debt of Loyalty, "You gain control of that creature if it regenerates this way"): the shield's own effect, part of the
// regeneration replacement (no trigger): the controller of the ability gains control of the object as it regenerates.
import { noteLastingControl } from '../rules-state/control-effects.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'

const REGENERATION_EVENTS = Symbol.for('a16.regenerationShieldEvents')
const REGENERATION_CONTROL = Symbol.for('rv47.regenerationControl')

export function addRememberedRegenerationShield(card, turnNumber, shieldId, extra = {}) {
  const list = Array.isArray(card.rememberedRegenerationShields) ? card.rememberedRegenerationShields : []
  card.rememberedRegenerationShields = [...list, { id: shieldId, turnNumber, exits: card.battlefieldExits ?? 0, ...extra }].slice(-50)
}

// Called as a shield is used up: `shieldsBefore` is the count of shields before. The remembered shields are the last of them.
export function useRememberedRegenerationShield(turnState, card, shieldsBefore) {
  // Only this object's shields of this turn (400.7: a permanent that left and came back has none of them).
  const remembered = (Array.isArray(card.rememberedRegenerationShields) ? card.rememberedRegenerationShields : [])
    .filter((entry) => entry.turnNumber === turnState.turnNumber && entry.exits === (card.battlefieldExits ?? 0))
  if (remembered.length === 0) { delete card.rememberedRegenerationShields; return null }
  if (shieldsBefore > remembered.length) return null
  const [used, ...rest] = remembered
  if (rest.length > 0) card.rememberedRegenerationShields = rest
  else delete card.rememberedRegenerationShields
  const queue = turnState[REGENERATION_EVENTS] ??= []
  queue.push({ type: 'regeneration-shield-used', cardId: used.id, regeneratedCardId: card.id })
  // Debt of Loyalty: the shield's controller gains control of it as it regenerates. RV47: the shield may be used while the
  // state-based actions walk over the battlefield, so the permanent moves once that walk is done (applyRegenerationControl).
  if (Number.isSafeInteger(used.gainControlSeatId)) {
    (turnState[REGENERATION_CONTROL] ??= []).push({ cardId: card.id, exits: card.battlefieldExits ?? 0, seatId: used.gainControlSeatId })
  }
  return used
}

// The control changes of the shields used since the last call (lasting ones, 611.2a / 613.1b).
export function applyRegenerationControl(seats, turnState) {
  const pending = turnState?.[REGENERATION_CONTROL]
  if (!Array.isArray(pending) || pending.length === 0) return
  for (const { cardId, exits, seatId } of pending.splice(0)) {
    const holder = seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === cardId))
    const card = holder?.battlefieldCards.find((candidate) => candidate.id === cardId)
    const recipient = seats.find((seat) => seat.id === seatId && !seat.isEliminated)
    if (!card || !recipient || (card.battlefieldExits ?? 0) !== exits) continue
    noteLastingControl(card, holder.id, recipient.id)
    if (holder === recipient) continue
    holder.battlefieldCards.splice(holder.battlefieldCards.indexOf(card), 1)
    holder.battlefieldCount = holder.battlefieldCards.length
    recipient.battlefieldCards ??= []
    recipient.battlefieldCards.push(card)
    recipient.battlefieldCount = recipient.battlefieldCards.length
    ;(turnState[REGENERATION_EVENTS] ??= []).push({ type: 'permanent-control-changed', cardId, previousSeatId: holder.id, seatId: recipient.id })
  }
}

export function clearRememberedRegenerationShields(card) {
  delete card.rememberedRegenerationShields
}

// RV47 (400.7, 701.19a): every regeneration shield belongs to the object that left, not to the one that returns.
export function clearRegenerationShields(card) {
  delete card.regenerationShields
  delete card.regenerationShield
  delete card.regenerationShieldTurnNumber
  delete card.rememberedRegenerationShields
}

// The queued regeneration events, moved into `events` (for the trigger check that follows).
export function drainRegenerationEvents(turnState, events) {
  const queue = turnState?.[REGENERATION_EVENTS]
  if (!Array.isArray(queue) || queue.length === 0 || !Array.isArray(events)) return
  events.push(...queue.splice(0))
}

// ---- "Spells you cast cost {1} less to cast for each target. Spells your opponents cast cost {1} more to cast for each target."
// A static's `playerAndPermanentRule: { spellCostPerTarget: { scope: 'you' | 'opponents', change: -N | N } }` (the rule definition's `playerAndPermanentRules`) of a
// permanent on the battlefield that hasn't lost its abilities; `generic` is the spell's generic mana so far. Increases apply before
// reductions (601.2f). The result may be below 0: later increases are still added before the caster's cost is 0 at least (rules-casting).
export function perTargetSpellCostChange(seats, turnState, casterSeatId, targetCount, generic, getRuleDefinition) {
  if (!Number.isSafeInteger(targetCount) || targetCount <= 0) return generic
  let increase = 0
  let reduction = 0
  for (const seat of seats ?? []) {
    for (const permanent of seat.battlefieldCards ?? []) {
      const rules = getRuleDefinition(permanent)?.playerAndPermanentRules ?? []
      if (rules.length === 0 || hasLostAllAbilities(permanent, seats, turnState)) continue
      for (const rule of rules) {
        const entry = rule?.spellCostPerTarget
        if (!entry) continue
        if (entry.scope === 'you' ? seat.id !== casterSeatId : seat.id === casterSeatId) continue
        if (entry.change > 0) increase += entry.change * targetCount
        else reduction += -entry.change * targetCount
      }
    }
  }
  return Math.min(999, generic + increase) - reduction
}


// ---- "You may cast this card from your graveyard, but not from anywhere else": a castFromZones permission with `only: true`. An error
// message when the card (`cardId`) isn't in one of those zones as it is cast, else null.
export function castOnlyFromOwnZonesError(seats, definition, cardId, actorSeatId) {
  const zones = (definition?.castOptions?.castFromZones ?? []).filter((permission) => permission?.only === true).flatMap((permission) => permission.zones ?? [])
  if (zones.length === 0) return null
  const field = { graveyard: 'graveyardCards', exile: 'exileCards' }
  const ownSeats = Number.isSafeInteger(actorSeatId)
    ? (seats ?? []).filter((seat) => seat.id === actorSeatId)
    : (seats ?? [])
  return ownSeats.some((seat) => zones.some((zone) => (seat[field[zone]] ?? []).some((card) => card.id === cardId)))
    ? null : `This card can be cast only from your ${zones.join(' or ')}.`
}
