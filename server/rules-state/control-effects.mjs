import { getCardRuleDefinition } from '../card-rules.mjs'
import { removePermanentFromCombat } from '../engine/combat-restrictions.mjs'
import { isFaceDownPermanent } from '../faces/face-down-identity.mjs'
import { evaluateSourceCondition, findBattlefieldCard, hasLostAllAbilities, withDerivationCache } from '../rules-characteristics.mjs'

// RV44: which player controls a permanent when several effects that changed its control are on it (613.7: the newest wins).
// Control in this engine is the battlefield the permanent is on. Four kinds of effect move it there, and each remembers
// the controller the permanent had before it:
// - until end of turn (or the end of a player's next turn): `temporaryControlReturnSeatId`
// - for as long as a source remains: `controlLinkedOriginalControllerSeatId`
// - a static ability ("you control enchanted creature"): `staticControlBaseSeatId` (rules-static-control.mjs)
// - for good: `lastingControlFromSeatId` (only read when the player it was given to leaves the game, 800.4a)
// RV45S: several of them can be on one permanent, also several linked ones. The newest one decides its controller. The flat
// `controlLinked...` fields hold the newest linked effect and `controlLinkedOlder` the linked ones before it; `controlOrder` (kept
// only while there is more than one effect) names them all from oldest to newest. "The controller before it" is always the player
// the next older effect gives control to, and for the oldest one the player who controls the permanent without any of them: when
// an effect in the middle ends nothing moves, and when the newest one ends the next one decides.

const TEMPORARY_FIELDS = ['temporaryControlReturnSeatId', 'temporaryControlReturnTurnNumber', 'temporaryControlReturnAfterSeatId',
  'temporaryControlGainedTurnNumber', 'temporaryControlGainerSeatId', 'temporaryControlReturnAtEndOfCombat']
const LINKED_FIELDS = ['controlLinkedSourceCardId', 'controlLinkedControllerSeatId', 'controlLinkedOriginalControllerSeatId',
  'controlLinkedRequiresSourceTapped', 'controlLinkedAnyController',
  // A14: "for as long as ... that creature's power remains less than or equal to this creature's power".
  'controlLinkedPowerAtMostSource',
  // P6.5D: "for as long as it has a shield counter on it" (Shield Broker).
  'controlLinkedWhileHasCounter']
const PROHIBITS = 'prohibitAttackAndBlockWhileSourceCardId'

const clearFields = (card, fields) => { for (const field of fields) delete card[field] }
const pick = (from, fields) => Object.fromEntries(fields.filter((field) => from[field] !== undefined).map((field) => [field, from[field]]))

// The "for as long as" effects on the permanent, oldest first.
export function linkedControlEffects(card) {
  const older = card.controlLinkedOlder ?? []
  if (typeof card.controlLinkedSourceCardId !== 'string') return older
  return [...older, { ...pick(card, LINKED_FIELDS),
    ...(card[PROHIBITS] === card.controlLinkedSourceCardId ? { [PROHIBITS]: card[PROHIBITS] } : {}) }]
}

function setLinkedEffects(card, entries) {
  clearFields(card, LINKED_FIELDS)
  delete card.controlLinkedOlder
  delete card[PROHIBITS]
  if (entries.length === 0) return
  if (entries.length > 1) card.controlLinkedOlder = entries.slice(0, -1)
  Object.assign(card, pick(entries.at(-1), LINKED_FIELDS))
  const prohibits = entries.findLast((entry) => entry[PROHIBITS])
  if (prohibits) card[PROHIBITS] = prohibits[PROHIBITS]
}

const linkedKey = (sourceCardId) => `linked:${sourceCardId}`

// Every control effect with an end on the permanent, oldest first: { key, gainer, previous, fields }.
function controlEffects(card) {
  const effects = []
  const temporary = (key, fields) => Number.isSafeInteger(fields?.temporaryControlReturnSeatId) && effects.push({ key, fields,
    gainer: fields.temporaryControlGainerSeatId, previous: fields.temporaryControlReturnSeatId })
  temporary('outer', card.temporaryControlOuter)
  temporary('temporary', pick(card, TEMPORARY_FIELDS))
  for (const entry of linkedControlEffects(card)) {
    effects.push({ key: linkedKey(entry.controlLinkedSourceCardId), fields: entry, gainer: entry.controlLinkedControllerSeatId,
      previous: entry.controlLinkedOriginalControllerSeatId })
  }
  if (card.staticControlEffects?.length) {
    effects.push({ key: 'static', fields: card.staticControlEffects, gainer: card.staticControlEffects.at(-1).seatId,
      previous: card.staticControlBaseSeatId })
  }
  const order = card.controlOrder
  if (order) effects.sort((first, second) => order.indexOf(first.key) - order.indexOf(second.key))
  return effects
}

// Writes the effects back, each with the controller before it.
function setControlEffects(card, effects) {
  clearControlEffects(card, true)
  delete card.staticControlEffects
  delete card.staticControlBaseSeatId
  const linked = []
  effects.forEach((effect, index) => {
    const previous = index > 0 ? effects[index - 1].gainer ?? effect.previous : effect.previous
    if (effect.key === 'static') Object.assign(card, { staticControlEffects: effect.fields, staticControlBaseSeatId: previous })
    else if (effect.key === 'outer') card.temporaryControlOuter = { ...effect.fields, temporaryControlReturnSeatId: previous }
    else if (effect.key === 'temporary') Object.assign(card, effect.fields, { temporaryControlReturnSeatId: previous })
    else linked.push({ ...effect.fields, controlLinkedOriginalControllerSeatId: previous })
  })
  setLinkedEffects(card, linked)
  if (effects.length > 1) card.controlOrder = effects.map((effect) => effect.key)
}

// Puts an effect on top; it takes the place of the one with the same key.
function addControlEffect(card, effect, fromSeatId) {
  const before = controlEffects(card)
  const replaced = before.find((entry) => entry.key === effect.key)
  const rest = withoutEffect(before, effect.key)
  const previous = rest.length > 0 ? rest.at(-1).gainer ?? fromSeatId : replaced?.previous ?? fromSeatId
  setControlEffects(card, [...rest, { ...effect, previous }])
}

// The effects without one of them: the next newer one now goes back to what that one went back to.
function withoutEffect(effects, key) {
  const index = effects.findIndex((effect) => effect.key === key)
  if (index < 0) return effects
  const rest = effects.toSpliced(index, 1)
  if (rest[index]) rest[index] = { ...rest[index], previous: effects[index].previous }
  return rest
}

// The effect ends: the player who controls the permanent now, or undefined when it stays with `currentSeatId`.
function endControlEffect(card, currentSeatId, key) {
  const before = controlEffects(card)
  const ended = before.find((effect) => effect.key === key)
  if (!ended) return undefined
  const rest = withoutEffect(before, key)
  setControlEffects(card, rest)
  // A newer effect keeps it where it is.
  if (before.at(-1) !== ended) return undefined
  // The player it was given to does not control it any more (something outside these effects moved it).
  if (Number.isSafeInteger(ended.gainer) && ended.gainer !== currentSeatId) return undefined
  const controllerSeatId = rest.at(-1)?.gainer ?? ended.previous
  return controllerSeatId === currentSeatId ? undefined : controllerSeatId
}

// A permanent that leaves the battlefield is a new object afterwards (400.7).
export function clearControlEffects(card, keepLasting = false) {
  clearFields(card, TEMPORARY_FIELDS)
  delete card.temporaryControlOuter
  delete card.controlOrder
  setLinkedEffects(card, [])
  if (!keepLasting) delete card.lastingControlFromSeatId
}

const earlierController = (card, seatId) => [card.lastingControlFromSeatId, ...controlEffects(card).map((effect) => effect.previous)]
  .find((candidate) => Number.isSafeInteger(candidate) && candidate !== seatId)

// `recipientSeatId` gains control for good of a permanent `fromSeatId` controls: the effects with an end no longer matter.
export function noteLastingControl(card, fromSeatId, recipientSeatId) {
  const before = earlierController(card, recipientSeatId) ?? fromSeatId
  clearControlEffects(card)
  if (Number.isSafeInteger(card.staticControlBaseSeatId)) card.staticControlBaseSeatId = recipientSeatId
  if (before !== recipientSeatId) card.lastingControlFromSeatId = before
}

// `gainerSeatId` gains control until end of turn, or (`afterSeatId`) until the end of that player's next turn.
export function noteTemporaryControl(card, fromSeatId, gainerSeatId, turnNumber, afterSeatId) {
  // The one that lasts longer goes on under the one until end of turn; otherwise the new one takes its place.
  if (afterSeatId === undefined && Number.isSafeInteger(card.temporaryControlReturnAfterSeatId)) {
    setControlEffects(card, withoutEffect(controlEffects(card), 'outer')
      .map((effect) => (effect.key === 'temporary' ? { ...effect, key: 'outer' } : effect)))
  }
  addControlEffect(card, { key: 'temporary', gainer: gainerSeatId, fields: { temporaryControlGainerSeatId: gainerSeatId,
    ...(afterSeatId === undefined ? { temporaryControlReturnTurnNumber: turnNumber }
      : { temporaryControlReturnAfterSeatId: afterSeatId, temporaryControlGainedTurnNumber: turnNumber }) } }, fromSeatId)
}

// `gainerSeatId` gains control for as long as a source remains (611.2b); `flags`: { requiresSourceTapped, powerAtMostSource,
// anyController, prohibitAttackAndBlock }.
export function noteLinkedControl(card, fromSeatId, gainerSeatId, sourceCardId, flags = {}) {
  addControlEffect(card, { key: linkedKey(sourceCardId), gainer: gainerSeatId, fields: {
    controlLinkedSourceCardId: sourceCardId, controlLinkedControllerSeatId: gainerSeatId,
    ...(flags.requiresSourceTapped ? { controlLinkedRequiresSourceTapped: true } : {}),
    ...(flags.powerAtMostSource ? { controlLinkedPowerAtMostSource: true } : {}),
    ...(flags.anyController ? { controlLinkedAnyController: true } : {}),
    ...(Number.isSafeInteger(flags.controlLinkedWhileMonarchSeatId) ? { controlLinkedWhileMonarchSeatId: flags.controlLinkedWhileMonarchSeatId } : {}),
    ...(typeof flags.controlLinkedWhileHasCounter === 'string' ? { controlLinkedWhileHasCounter: flags.controlLinkedWhileHasCounter } : {}),
    ...(flags.prohibitAttackAndBlock ? { [PROHIBITS]: sourceCardId } : {}) } }, fromSeatId)
}

// The control statics applying now (rules-static-control.mjs), `added` when one of them is new: the player who controls it now.
export function noteStaticControl(card, currentSeatId, entries, added) {
  if (entries.length === 0) return endControlEffect(card, currentSeatId, 'static')
  const gainer = entries.at(-1).seatId
  if (added) addControlEffect(card, { key: 'static', fields: entries, gainer }, currentSeatId)
  else card.staticControlEffects = entries
  return controlEffects(card).at(-1).gainer
}

// Whether the permanent has a control effect with an end.
export const hasControlEffects = (card) => controlEffects(card).length > 0

// Whether the control the permanent's controller has until end of turn (or longer) ends in this cleanup step.
export const temporaryControlEnds = (card, turnState) => card.temporaryControlReturnTurnNumber === turnState.turnNumber
  || Number.isSafeInteger(card.temporaryControlReturnAfterSeatId) && turnState.activeSeatId === card.temporaryControlReturnAfterSeatId
    && turnState.turnNumber > card.temporaryControlGainedTurnNumber

export function endTemporaryControl(card, currentSeatId) {
  const controllerSeatId = endControlEffect(card, currentSeatId, 'temporary')
  clearFields(card, TEMPORARY_FIELDS)
  if (card.temporaryControlOuter) {
    setControlEffects(card, controlEffects(card).map((effect) => (effect.key === 'outer' ? { ...effect, key: 'temporary' } : effect)))
  }
  return controllerSeatId
}

export const endLinkedControl = (card, currentSeatId, sourceCardId = card.controlLinkedSourceCardId) =>
  endControlEffect(card, currentSeatId, linkedKey(sourceCardId))

// The effects that gave a player who leaves the game control of the permanent end.
function endControlEffectsOf(card, seatId) {
  const current = controlEffects(card)
  if (current.length === 0) return
  let changed = false
  let next = current
  const staticEffect = next.find((effect) => effect.key === 'static')
  if (staticEffect && Array.isArray(staticEffect.fields) && staticEffect.fields.some((entry) => entry.seatId === seatId)) {
    const remainingStatic = staticEffect.fields.filter((entry) => entry.seatId !== seatId)
    changed = true
    if (remainingStatic.length === 0) {
      next = withoutEffect(next, 'static')
    } else {
      next = next.map((effect) => effect.key === 'static'
        ? { ...effect, fields: remainingStatic, gainer: remainingStatic.at(-1).seatId }
        : effect)
    }
  }
  const deadKeys = next.filter((effect) => effect.key !== 'static' && effect.gainer === seatId).map((effect) => effect.key)
  if (deadKeys.length > 0) {
    changed = true
    next = deadKeys.reduce(withoutEffect, next)
  }
  if (changed) setControlEffects(card, next)
}

// CR 800.4c: If a control-changing effect ends, no other control-changing effect applies to the permanent,
// and the player who controlled it by default has left the game, the permanent is exiled immediately.
export function exileIfDefaultControllerLeftGame(seats, turnState, card, fromSeat, targetSeatId, events = []) {
  if (!Number.isSafeInteger(targetSeatId) || targetSeatId === fromSeat?.id) return false
  if (hasControlEffects(card)) return false
  const targetSeat = seats.find((s) => s.id === targetSeatId)
  if (!targetSeat || !targetSeat.isEliminated) return false
  const idx = (fromSeat?.battlefieldCards ?? []).indexOf(card)
  if (idx < 0) return false
  fromSeat.battlefieldCards.splice(idx, 1)
  fromSeat.battlefieldCount = fromSeat.battlefieldCards.length
  clearControlEffects(card)
  delete card.staticControlEffects
  delete card.staticControlBaseSeatId
  if (turnState) {
    if (Array.isArray(turnState.attackers)) {
      turnState.attackers = turnState.attackers.filter((a) => a.cardId !== card.id)
    }
    if (Array.isArray(turnState.blockers)) {
      turnState.blockers = turnState.blockers.filter((b) => b.cardId !== card.id && b.attackerId !== card.id)
    }
  }
  if (card.isToken !== true) {
    const ownerId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : fromSeat.id
    const owner = seats.find((s) => s.id === ownerId && !s.isEliminated)
    if (owner) {
      owner.exileCards ??= []
      owner.exileCards.push(card)
      owner.exileCount = owner.exileCards.length
    }
  }
  if (Array.isArray(events)) {
    events.push({ type: 'permanent-exiled', cardId: card.id, seatId: fromSeat.id })
  }
  return true
}

// 800.4a: a player leaves the game. Every object that player owns leaves with them, and the effects that gave them control of
// other players' permanents (and spells on the stack) end; non-card stack objects they still control cease to exist; any remaining
// permanent or spell they still control is exiled. If the leaving player had priority, priority passes to the next active player.
export function removePlayersObjects(seats, leaving, turnState = null) {
  const ownerOf = (card, seat) => (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id)
  for (const card of leaving.battlefieldCards ?? []) {
    if (ownerOf(card, leaving) === leaving.id) continue
    const owner = seats.find((seat) => seat.id === card.ownerSeatId && !seat.isEliminated)
    const earlier = earlierController(card, leaving.id)
    // The effects that gave other players control go on; the newest of them decides.
    endControlEffectsOf(card, leaving.id)
    const beforeSeatId = controlEffects(card).at(-1)?.gainer ?? earlier
    const before = seats.find((seat) => seat.id === beforeSeatId && !seat.isEliminated)
    if (!before || !hasControlEffects(card)) {
      clearControlEffects(card)
      delete card.staticControlEffects
      delete card.staticControlBaseSeatId
    }
    if (before) {
      before.battlefieldCards.push(card)
      before.battlefieldCount = before.battlefieldCards.length
    } else if (owner && card.isToken !== true) {
      owner.exileCards ??= []
      owner.exileCards.push(card)
      owner.exileCount = owner.exileCards.length
    }
  }
  leaving.battlefieldCards = []
  for (const seat of seats) {
    if (seat === leaving) continue
    for (const card of seat.battlefieldCards ?? []) endControlEffectsOf(card, leaving.id)
    for (const [zone, count] of [['battlefieldCards', 'battlefieldCount'], ['graveyardCards', 'graveyardCount'], ['exileCards', 'exileCount'], ['handCards', 'handCount'], ['mainDeck', 'deckCount']]) {
      if (!Array.isArray(seat[zone]) || !seat[zone].some((card) => ownerOf(card, seat) === leaving.id)) continue
      seat[zone] = seat[zone].filter((card) => ownerOf(card, seat) !== leaving.id)
      if (count && seat[count] !== undefined) seat[count] = seat[zone].length
    }
  }
  if (turnState && typeof turnState === 'object') {
    if (Array.isArray(turnState.stack) && turnState.stack.length > 0) {
      const nextStack = []
      for (const item of turnState.stack) {
        if (!item || typeof item !== 'object') continue
        const itemOwnerId = Number.isSafeInteger(item.ownerSeatId)
          ? item.ownerSeatId
          : Number.isSafeInteger(item.cardSnapshot?.ownerSeatId)
            ? item.cardSnapshot.ownerSeatId
            : item.controllerSeatId
        if (itemOwnerId === leaving.id) continue
        if (Array.isArray(item.controlHistory)) {
          item.controlHistory = item.controlHistory.filter((sid) => sid !== leaving.id)
        }
        if (item.controllerSeatId === leaving.id && Array.isArray(item.controlHistory) && item.controlHistory.length > 0) {
          const prior = [...item.controlHistory].reverse().find((sid) =>
            seats.some((s) => s.id === sid && !s.isEliminated))
          if (Number.isSafeInteger(prior)) {
            item.controllerSeatId = prior
          }
        }
        if (item.controllerSeatId === leaving.id) {
          const isCardBackedSpell = item.kind === 'spell'
            && item.isCopy !== true
            && item.cardSnapshot
            && item.cardSnapshot.isToken !== true
          if (isCardBackedSpell) {
            const owner = seats.find((seat) => seat.id === itemOwnerId && !seat.isEliminated)
            if (owner) {
              owner.exileCards ??= []
              owner.exileCards.push(structuredClone(item.cardSnapshot))
              owner.exileCount = owner.exileCards.length
            }
          }
          continue
        }
        nextStack.push(item)
      }
      turnState.stack = nextStack
    }
    if (Array.isArray(turnState.passedPrioritySeatIds)) {
      turnState.passedPrioritySeatIds = turnState.passedPrioritySeatIds.filter((id) => id !== leaving.id)
    }
    if (turnState.prioritySeatId === leaving.id && seats.length > 0) {
      const startIdx = Math.max(0, seats.findIndex((seat) => seat.id === leaving.id))
      for (let offset = 1; offset <= seats.length; offset += 1) {
        const candidate = seats[(startIdx + offset) % seats.length]
        if (candidate && !candidate.isEliminated) {
          turnState.prioritySeatId = candidate.id
          break
        }
      }
    }
  }
}

const isStaticControlEffect = (effect) => effect?.layer === 'control' && effect.operation?.type === 'gainControl'

function wantedControl(seats, turnState) {
  const wanted = new Map()
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const card of seat.battlefieldCards ?? []) {
      const effects = getCardRuleDefinition(card)?.continuousEffects
      if (!Array.isArray(effects) || !effects.some(isStaticControlEffect)) continue
      if (isFaceDownPermanent(card) || hasLostAllAbilities(card, seats, turnState)) continue
      for (const effect of effects.filter(isStaticControlEffect)) {
        if (effect.targetSelector !== 'attachedCreature' || typeof card.attachedToCardId !== 'string') continue
        if (effect.when && !evaluateSourceCondition(effect.when, seats, turnState, seat.id, card.id)) continue
        if (!findBattlefieldCard(seats, card.attachedToCardId)) continue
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
    const added = next.length > kept.length
    const controllerSeatId = noteStaticControl(card, seat.id, next, added)
    const controller = seats.find((candidate) => candidate.id === controllerSeatId && !candidate.isEliminated)
    if (controller && controller.id !== seat.id) moveToSeat(seats, turnState, card, seat, controller, events)
    else exileIfDefaultControllerLeftGame(seats, turnState, card, seat, controllerSeatId, events)
  }
  return events
}
