import { PROGRAM_INSTRUCTION_TYPE, startProcedure } from '../engine/index.mjs'
import { deriveCardCharacteristics, hasCreatureSubtype, isCreature } from '../rules-characteristics.mjs'
import { getRuntimeArray } from '../rules-state.mjs'
import { inferTargetsFromInstructions, isLegalTarget, sourceWithAnnouncedX } from '../rules-targeting.mjs'
import { copyTargetOptions, targetsDependOnEachOther } from '../engine/new-targets.mjs'

export function recordCreatureSubtypeEntriesThisTurn(seats, turnState, events) {
  const entries = getRuntimeArray(turnState, 'creatureSubtypeEntriesThisTurn')
  for (const event of events) {
    if (event.type !== 'permanent-entered'
      || !Number.isSafeInteger(event.seatId)
      || typeof event.cardId !== 'string') continue
    const card = seats.flatMap((seat) => [
      ...(seat.battlefieldCards ?? []),
      ...(seat.graveyardCards ?? []),
      ...(seat.exileCards ?? []),
      ...(seat.handCards ?? []),
    ]).find((item) => item.id === event.cardId)
    if (!card) continue
    const characteristics = deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    )
    if (!isCreature(card, characteristics)) continue
    const subtypes = ['Bird', 'Frog', 'Otter', 'Rat'].filter((subtype) =>
      hasCreatureSubtype(card, subtype, characteristics))
    if (characteristics.keywords.some((keyword) =>
      keyword.toLocaleLowerCase('en') === 'changeling')) {
      subtypes.push('Bird', 'Frog', 'Otter', 'Rat')
    }
    if (subtypes.length > 0) {
      entries.push({ seatId: event.seatId, subtypes: [...new Set(subtypes)] })
    }
  }
  if (entries.length > 1000) entries.splice(0, entries.length - 1000)
}

// A copy that may choose new targets: for each of its targets with other
// legal choices, its controller keeps the target or picks a new one. The
// choices run as a procedure on the copy. Returns whether it waits.
export function startCopyTargetChoices(seats, turnState, copy) {
  const targets = copy.targets?.length
    ? copy.targets
    : inferTargetsFromInstructions(copy.instructions ?? [])
  copy.targets = targets
  // RV43S: targets that depend on one another ("another target creature with the same controller") are chosen one after the
  // other, each against the ones already chosen (engine/new-targets.mjs).
  const firstIndex = copy.copyTargetIndex ?? 0
  const oneByOne = targetsDependOnEachOther(targets)
  delete copy.copyTargetSelectionPending
  delete copy.copyTargetIndex
  const choices = targets.slice(0, 10).map((target, targetIndex) => {
    if (oneByOne && targetIndex < firstIndex) return []
    const options = copyTargetOptions(seats, turnState, copy, targetIndex)
    if (options.length === 0) return []
    const binding = `copyTarget${targetIndex}`
    const keep = isLegalTarget(seats, turnState, target, copy.controllerSeatId, sourceWithAnnouncedX(copy.cardSnapshot, copy.xValue))
      ? [{ value: 'keep', label: 'Keep the current target' }] : []
    return [
      { do: 'chooseOption', chooser: 'you', bind: binding,
        prompt: `Choose a new target for ${String(copy.label ?? 'the copy').slice(0, 150)}, or keep the current one.`,
        from: { values: [...keep, ...options.map(({ value, label }) => ({ value, label: `Change the target to ${label}` }))].slice(0, 300) } },
      { op: 'mark', mark: 'copyTargetChosen', data: { targetIndex, binding } },
    ]
  })
  const nextIndex = choices.findIndex((steps) => steps.length > 0)
  if (nextIndex < 0) return false
  const program = oneByOne ? choices[nextIndex] : choices.flat()
  if (oneByOne && nextIndex + 1 < targets.length) Object.assign(copy, { copyTargetSelectionPending: true, copyTargetIndex: nextIndex + 1 })
  const started = startProcedure(seats, turnState, { kind: 'copyTargets', controllerSeatId: copy.controllerSeatId,
    stackObjectId: copy.id, label: String(copy.label ?? 'Copy').slice(0, 120), program })
  return started.status === 'waiting'
}


export function drawingSeatIds(instructions, stackObject) {
  const seatIds = []
  const visit = (steps, instruction) => {
    for (const step of steps ?? []) {
      if (step.op === 'draw') {
        const players = step.players
        if (players === 'you') seatIds.push(stackObject.controllerSeatId)
        else if (Number.isSafeInteger(players?.seat)) seatIds.push(players.seat)
        else if (Number.isSafeInteger(instruction[players?.seat?.slot])) seatIds.push(instruction[players.seat.slot])
      }
      for (const key of ['then', 'else', 'body']) if (Array.isArray(step[key])) visit(step[key], instruction)
    }
  }
  for (const entry of instructions) {
    const instruction = entry
    if (instruction.type === PROGRAM_INSTRUCTION_TYPE && !entry.effectContinuation) visit(instruction.program, instruction)
  }
  // An illegal player target (-1) draws nothing (608.2b).
  return seatIds.filter((seatId) => seatId >= 0)
}

// Activate a land's mana ability (CR 605.3b). Costs are paid, the land is
// tapped, and mana is added immediately. Post-mana damage/life-gain events
// (pain lands, Grove of the Burnwillows, Springjack Pasture, Overabundance)
// run through a resumable procedure so replacement choices (CR 616.1, optional
// yesNo / orderObjects) pause cleanly at the event itself and resume after.

export function countAbilityResolution(turnState, stackObject, allTargetsIllegal) {
  if (allTargetsIllegal || stackObject.resolutionNumberThisTurn !== undefined
    || !['triggeredAbility', 'activatedAbility'].includes(stackObject.kind)
    || !JSON.stringify(stackObject.instructions ?? []).includes('"resolvedThisTurn"')) return
  const key = [stackObject.sourceCardId, stackObject.cardSnapshot?.battlefieldExits ?? 0,
    stackObject.instructions.find((instruction) => instruction?.label)?.label ?? stackObject.label].join('|').slice(0, 300)
  const counts = turnState.abilityResolutions
    && turnState.abilityResolutions.turnNumber === turnState.turnNumber
    ? (turnState.abilityResolutions.counts ?? {}) : {}
  stackObject.resolutionNumberThisTurn = (counts[key] ?? 0) + 1
  turnState.abilityResolutions = { turnNumber: turnState.turnNumber, counts: { ...counts, [key]: stackObject.resolutionNumberThisTurn } }
}


// ET8: a spell that ends the turn is exiled with everything else on the stack,
// itself included (723.1a), instead of going to its owner's graveyard.
export function endTurnExile(stackObject, turnState) {
  if (turnState.endTurnRequested === true || turnState.endCombatRequested === true) stackObject.exileIfWouldEnterGraveyard = true
  return stackObject
}
