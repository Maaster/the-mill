import { evaluateSourceQuantity, findBattlefieldCard } from '../rules-characteristics.mjs'

export function sourceWithAnnouncedX(card, xValue) {
  return card && Number.isSafeInteger(xValue) && xValue >= 0 ? { ...card, spellXValue: xValue, announcedX: xValue } : card
}

// RV43S: the player who controls the target another target refers to, or last controlled it (608.2h).

export function targetIdentity(target) {
  if (typeof target?.stackObjectId === 'string') return `stack:${target.stackObjectId}`
  if (typeof target?.cardId === 'string') return `card:${target.cardId}`
  if (Number.isSafeInteger(target?.seatId)) return `seat:${target.seatId}`
  return null
}


export function inferTargetsFromInstructions(instructions) {
  const targets = []
  const seen = new Set()
  for (const instruction of instructions) {
    // Effect programs declare their targets explicitly; once the slot fields
    // are filled, the declared target refers to the chosen object.
    if (instruction.type === 'effectProgram') {
      // Any number of target players (the targetSeatIds list slot).
      if (targetsPlayerList(instruction)) {
        for (const seatId of instruction.targetSeatIds) {
          if (!seen.has('seat:' + seatId)) {
            seen.add('seat:' + seatId)
            targets.push({ seatId })
          }
        }
      }
      for (const declared of instruction.targets ?? []) {
        const target = { ...declared,
          // XR1: a target limited by an amount of the event ("that much").
          ...(declared.where && instruction.bindings && /"(?:boundNumber|binding)"/.test(JSON.stringify(declared.where))
            ? { whereBindings: instruction.bindings } : {}) }
        if (target.cardId === 'targetCard' && typeof instruction.targetCardId === 'string') {
          target.cardId = instruction.targetCardId
        }
        if (target.cardId === 'secondTargetCard' && typeof instruction.secondTargetCardId === 'string') {
          target.cardId = instruction.secondTargetCardId
        }
        // A clause whose only card target is its second target keeps it in
        // its own targetCardId field (filled from 'secondTargetCard').
        if (target.cardId === 'secondTargetCard' && instruction.secondTargetCardId === undefined
          && typeof instruction.targetCardId === 'string' && instruction.targetCardId !== 'secondTargetCard') {
          target.cardId = instruction.targetCardId
        }
        if (target.seatId === 'targetSeat' && Number.isSafeInteger(instruction.targetSeatId)) {
          target.seatId = instruction.targetSeatId
        }
        if (target.stackObjectId === 'targetStackObjectId'
          && typeof instruction.targetStackObjectId === 'string') {
          target.stackObjectId = instruction.targetStackObjectId
        }
        // A controller requirement may name the instruction field holding the
        // seat (for example the defending player of a combat trigger).
        if (typeof target.requireControllerSeatId === 'string') {
          const seatId = instruction[target.requireControllerSeatId]
          if (Number.isSafeInteger(seatId)) target.requireControllerSeatId = seatId
          else delete target.requireControllerSeatId
        }
        if (typeof target.requirePlaneswalkerOrProtectedBattleSeatId === 'string') {
          const seatId = instruction[target.requirePlaneswalkerOrProtectedBattleSeatId]
          if (Number.isSafeInteger(seatId)) target.requirePlaneswalkerOrProtectedBattleSeatId = seatId
          else delete target.requirePlaneswalkerOrProtectedBattleSeatId
        }
        // Likewise a graveyard owner (the defending player of a combat trigger).
        if (typeof target.requireGraveyardOwnerSeatId === 'string') {
          const seatId = instruction[target.requireGraveyardOwnerSeatId]
          if (Number.isSafeInteger(seatId)) target.requireGraveyardOwnerSeatId = seatId
          else delete target.requireGraveyardOwnerSeatId
        }
        // P6.3E: likewise an exile owner (Time Reaper: exiled card owned by defending player).
        if (typeof target.requireExileOwnerSeatId === 'string') {
          const seatId = instruction[target.requireExileOwnerSeatId]
          if (Number.isSafeInteger(seatId)) target.requireExileOwnerSeatId = seatId
          else delete target.requireExileOwnerSeatId
        }
        // Likewise an excluded card (`excludeCardIdField`: the field holding it,
        // for example another attacking creature than the event's).
        if (typeof target.excludeCardIdField === 'string') {
          const cardId = instruction[target.excludeCardIdField]
          delete target.excludeCardIdField
          if (typeof cardId === 'string' && cardId !== 'eventCard') target.excludeCardId = cardId
        }
        // "Any target": a card or a player. Once one is chosen, the other slot
        // is not part of the target.
        if (declared.cardId === 'targetCard' && declared.seatId === 'targetSeat') {
          if (Number.isSafeInteger(target.seatId)) delete target.cardId
          else if (target.cardId !== 'targetCard') delete target.seatId
        }
        const identity = target.seatId === 'targetSeat' ? 'seat:targetSeat' : targetIdentity(target)
        if (!identity || seen.has(identity)) continue
        seen.add(identity)
        targets.push(target)
      }
    }
  }
  return targets
}

// "N damage divided as you choose among one, two, or three targets" (601.2d):
// each chosen target's share, at least 1 each, adding up to `amount`. With one
// target the share may be left out. Returns the shares, or null.
export function dividedShares(amount, targetCount, shares) {
  if (!Number.isSafeInteger(amount) || amount < 1) return null
  if (targetCount === 0) return shares === undefined || Array.isArray(shares) && shares.length === 0 ? [] : null
  if (shares === undefined) return targetCount === 1 ? [amount] : null
  if (!Array.isArray(shares) || shares.length !== targetCount
    || !shares.every((share) => Number.isSafeInteger(share) && share >= 1)
    || shares.reduce((total, share) => total + share, 0) !== amount) return null
  return [...shares]
}

// "Counter target spell that targets ..." (requireSpellTargeting): what one
// of the spell's own targets must be, seen by the countering player. This
// describes the spell's targets; it does not target them, so hexproof and
// protection don't matter.

export function instructionTargetIdentity(instruction) {
  if (instruction.targeted === false) return null
  if (typeof instruction.targetStackObjectId === 'string') {
    return `stack:${instruction.targetStackObjectId}`
  }
  if (typeof instruction.stackObjectId === 'string') return `stack:${instruction.stackObjectId}`
  if (typeof instruction.targetCardId === 'string') return `card:${instruction.targetCardId}`
  if (Number.isSafeInteger(instruction.targetSeatId)) return `seat:${instruction.targetSeatId}`
  return null
}

// An effect program targeting any number of players (its filled
// targetSeatIds list).
export function targetsPlayerList(instruction) {
  return instruction?.type === 'effectProgram' && Array.isArray(instruction.targetSeatIds)
}

// The amount as it is now, or 'X' when it depends on a choice made while casting or activating (the announced X, a kicker): the client
// then sets X to the shares' total.
// The fixed number added to the announced X by this amount, or null when it is something else.
function xPlus(spec) {
  if (spec?.stackX !== undefined) return 0
  const parts = Array.isArray(spec?.sum) ? spec.sum : []
  const fixed = parts.filter((part) => part?.stackX === undefined)
  return parts.length === fixed.length + 1 && fixed.every(Number.isSafeInteger) ? fixed.reduce((total, part) => total + part, 0) : null
}

export function clientDivideAmount(seats, turnState, controllerSeatId, card, declaration) {
  const spec = declaration?.divideAmount
  if (spec === undefined || Number.isSafeInteger(spec)) return spec
  if (spec === 'X') return 'X'
  // RV46S: "X plus 1 damage divided ...": the shares' total is X and the number added to it.
  const plus = xPlus(spec)
  if (plus !== null) return plus === 0 ? 'X' : { x: true, plus }
  // "3 damage divided ..., or 6 if it was kicked": the cost paid decides; the server checks which total applies.
  const branches = spec.if?.costPaid !== undefined ? [spec.then, spec.else] : []
  if (branches.length === 2 && branches.every(Number.isSafeInteger)) return { oneOf: [...new Set(branches)] }
  if (/"(?:stackX|costPaid)"/.test(JSON.stringify(spec))) return 'X'
  return Math.min(999, evaluateSourceQuantity(spec, seats, turnState, controllerSeatId, card?.id, card))
}

// The activated abilities sent to the client, with the live amount of one that divides a counted amount (`targetDivideAmount`).
export function withClientDivideAmounts(abilities, seats, turnState, card) {
  return abilities.map((ability) => {
    const declaration = (ability.instructions ?? []).flatMap((instruction) => instruction?.targets ?? [])[0]
    if (declaration?.divideAmount === undefined || Number.isSafeInteger(declaration.divideAmount)) return ability
    const controller = seats.find((seat) => (seat.battlefieldCards ?? []).some((item) => item.id === card?.id))
    const amount = clientDivideAmount(seats, turnState, controller?.id, card, declaration)
    return Number.isSafeInteger(amount) ? { ...ability, targetDivideAmount: amount } : ability
  })
}

// 700.13: a player commits a crime as they cast a spell, activate an ability
// or put a triggered ability on the stack that targets at least one opponent,
// a permanent, spell or ability an opponent controls, or a card in an
// opponent's graveyard. (TN3)
export function targetsAreCrime(seats, turnState, actorSeatId, { cardIds = [], seatIds = [], stackObjectIds = [] } = {}) {
  const opponent = (seatId) => Number.isSafeInteger(seatId) && seatId !== actorSeatId
  return seatIds.some(opponent)
    || cardIds.some((cardId) => typeof cardId === 'string'
      && (opponent(findBattlefieldCard(seats, cardId)?.seat.id)
        || seats.some((seat) => opponent(seat.id) && (seat.graveyardCards ?? []).some((card) => card.id === cardId))))
    || stackObjectIds.some((stackObjectId) => typeof stackObjectId === 'string'
      && opponent(turnState.stack?.find((item) => item.id === stackObjectId)?.controllerSeatId))
}
