// SC2: "You control enchanted creature" (layer 2, 613.1b): a static ability
// of an Aura on the battlefield gives the Aura's controller control of the
// permanent it enchants for as long as it stays attached. Control in this
// engine is the battlefield the permanent is on, so the static is applied by
// moving the permanent: each permanent keeps the control statics applying to
// it in the order they began to apply (their timestamps, 613.7), and the
// newest decides its controller; when none applies any more it returns to
// the controller it had before the first (`staticControlBaseSeatId`).
// A permanent that changes control is removed from combat (506.4) and the
// change is reported as a `permanent-control-changed` event.
//
// Called from performStateBasedActions (rules-state.mjs), before and after
// the state-based actions, so the static applies as soon as the game state is
// checked again after the Aura attaches, moves or leaves.
import { exileIfDefaultControllerLeftGame, noteStaticControl } from './control-effects.mjs'
import { getCardRuleDefinition } from '../card-rules.mjs'
import { removePermanentFromCombat } from '../engine/combat-restrictions.mjs'
import { evaluateSourceCondition, findBattlefieldCard, hasLostAllAbilities, withDerivationCache } from '../rules-characteristics.mjs'

const faceDown = (card) => card.isMorphedFaceDown === true || card.isDisguisedFaceDown === true
  || card.isCloakedFaceDown === true || card.isManifestedFaceDown === true

// Whether a continuous effect of a rule definition is a control static.
const isStaticControlEffect = (effect) => effect?.layer === 'control' && effect.operation?.type === 'gainControl'

// The control statics applying now: permanent id -> [{ sourceCardId, seatId }].
function wantedControl(seats, turnState) {
  const wanted = new Map()
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const card of seat.battlefieldCards ?? []) {
      const effects = getCardRuleDefinition(card)?.continuousEffects
      if (!Array.isArray(effects) || !effects.some(isStaticControlEffect)) continue
      if (faceDown(card) || hasLostAllAbilities(card, seats, turnState)) continue
      for (const effect of effects.filter(isStaticControlEffect)) {
        if (effect.targetSelector !== 'attachedCreature' || typeof card.attachedToCardId !== 'string') continue
        if (effect.when && !evaluateSourceCondition(effect.when, seats, turnState, seat.id, card.id)) continue
        if (!findBattlefieldCard(seats, card.attachedToCardId)) continue
        // A14: "The monarch controls enchanted creature": the monarch, if there is one (none: the static does nothing).
        const controllerSeatId = effect.operation?.controller === 'monarch' ? turnState?.monarchSeatId : seat.id
        if (!Number.isSafeInteger(controllerSeatId) || !seats.some((entry) => entry.id === controllerSeatId && !entry.isEliminated)) continue
        const entries = wanted.get(card.attachedToCardId) ?? []
        if (!entries.some((entry) => entry.sourceCardId === card.id)) entries.push({ sourceCardId: card.id, seatId: controllerSeatId })
        wanted.set(card.attachedToCardId, entries)
      }
    }
  }
  return wanted
}

function moveToSeat(seats, turnState, card, from, to, events) {
  from.battlefieldCards.splice(from.battlefieldCards.indexOf(card), 1)
  from.battlefieldCount = from.battlefieldCards.length
  to.battlefieldCards ??= []
  to.battlefieldCards.push(card)
  to.battlefieldCount = to.battlefieldCards.length
  removePermanentFromCombat(turnState, card.id)
  events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: from.id, seatId: to.id })
}

// Applies the control statics; returns the control-change events.
export function applyStaticControlEffects(seats, turnState) {
  const events = []
  const wanted = withDerivationCache(seats, turnState, () => wantedControl(seats, turnState))
  const affected = seats.flatMap((seat) => (seat.battlefieldCards ?? [])
    .filter((card) => Array.isArray(card.staticControlEffects) || wanted.has(card.id)).map((card) => ({ seat, card })))
  for (const { seat, card } of affected) {
    const now = wanted.get(card.id) ?? []
    const previous = Array.isArray(card.staticControlEffects) ? card.staticControlEffects : []
    const kept = previous.filter((entry) => now.some((item) => item.sourceCardId === entry.sourceCardId))
      .map((entry) => now.find((item) => item.sourceCardId === entry.sourceCardId))
    const next = [...kept, ...now.filter((item) => !previous.some((entry) => entry.sourceCardId === item.sourceCardId))]
    if (JSON.stringify(next) === JSON.stringify(previous)) continue
    // RV45S: one that just began to apply is the newest control effect; when the last one ends under a newer effect the permanent stays.
    const added = next.length > kept.length
    const controllerSeatId = noteStaticControl(card, seat.id, next, added)
    const controller = seats.find((candidate) => candidate.id === controllerSeatId && !candidate.isEliminated)
    if (controller && controller.id !== seat.id) moveToSeat(seats, turnState, card, seat, controller, events)
    else exileIfDefaultControllerLeftGame(seats, turnState, card, seat, controllerSeatId, events)
  }
  return events
}
