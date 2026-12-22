import { startProcedure } from '../engine/index.mjs'
import { inferTargetsFromInstructions, isLegalTarget } from '../rules-targeting.mjs'

// PO1 / P6.3A: the declared target(s) of a spliced card's text: undefined without
// one, a single target or an array of 2 targets (spliceTwoTargets), or null when unsupported.
export function declaredSpliceTarget(definition) {
  const declared = inferTargetsFromInstructions(definition.effect).filter((target) => ['targetCard', 'secondTargetCard'].includes(target.cardId)
    || target.seatId === 'targetSeat' || target.stackObjectId !== undefined)
  const targets = [...new Map(declared.map((target) => [JSON.stringify(target), target])).values()]
  if (targets.length === 0) return undefined
  if (definition.traits?.spliceTwoTargets === true && targets.length === 2
    && targets.every((t) => t.stackObjectId === undefined && t.maxTargets === undefined && t.cardId !== undefined)) {
    return targets
  }
  const [target] = targets
  return targets.length > 1 || target.stackObjectId !== undefined || target.cardId === 'secondTargetCard' || target.maxTargets !== undefined ? null : target
}

export function spliceTargetCandidates(seats, turnState, target, controllerSeatId, card) {
  const { cardId, seatId, ...requirements } = target
  const legal = (chosen) => isLegalTarget(seats, turnState, { ...requirements, ...chosen }, controllerSeatId, card)
  const zone = requirements.zone === 'graveyard' ? 'graveyardCards' : 'battlefieldCards'
  return [
    ...(seatId !== undefined ? seats.filter((seat) => seat.resumeToken && !seat.isEliminated && legal({ seatId: seat.id }))
      .map((seat) => ({ value: `seat:${seat.id}`, label: seat.playerName?.trim() || seat.name?.trim() || `Player ${seat.id}` })) : []),
    ...(cardId !== undefined ? seats.filter((seat) => !seat.isEliminated).flatMap((seat) => (seat[zone] ?? [])
      .filter((candidate) => legal({ cardId: candidate.id }))
      .map((candidate) => ({ value: candidate.id, label: `${String(candidate.name).slice(0, 150)} (${seat.playerName?.trim() || seat.name?.trim() || `Player ${seat.id}`})` }))) : []),
  ].slice(0, 300)
}

export function startSpliceTargetChoice(seats, turnState, stackObject, spliced) {
  const program = spliced.flatMap(({ card, target }, index) => {
    const list = Array.isArray(target) ? target : [target]
    return list.flatMap((entry, subIndex) => {
      const { cardId, seatId: _seat, ...requirements } = entry
      const bindName = list.length > 1 ? `splice${index}_${subIndex}` : `splice${index}`
      return [
        { do: 'chooseOption', chooser: 'you', bind: bindName, alwaysAsk: true,
          prompt: `Choose ${list.length > 1 ? `target ${subIndex + 1}` : 'a target'} for ${card.name} (spliced).`,
          from: { values: spliceTargetCandidates(seats, turnState, entry, stackObject.controllerSeatId, stackObject.cardSnapshot) } },
        { op: 'mark', mark: 'spliceTargetChosen', data: { name: card.name, binding: bindName, requirements, ...(cardId === 'secondTargetCard' ? { slot: 'secondTargetCardId' } : {}) } },
      ]
    })
  })
  startProcedure(seats, turnState, { kind: 'spliceTarget', controllerSeatId: stackObject.controllerSeatId, stackObjectId: stackObject.id,
    label: 'Splice', program })
}
