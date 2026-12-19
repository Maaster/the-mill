// What an `effectProgram` instruction does, read without running it.

type StepRecord = Record<string, any>

function valueHasStep(value: unknown, predicate: (step: StepRecord) => boolean): boolean {
  if (Array.isArray(value)) return value.some((item) => valueHasStep(item, predicate))
  if (value === null || typeof value !== 'object') return false
  const record = value as StepRecord
  // Do not descend into nested effectProgram definitions (e.g. inside grantTriggers / grantActivated / createEmblem).
  if (record.type === 'effectProgram') return false
  return predicate(record) || Object.values(record).some((item) => valueHasStep(item, predicate))
}

// Whether a compiled instruction's program contains a step matching `predicate`.
export function programHasStep(instruction: unknown, predicate: (step: StepRecord) => boolean): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'effectProgram' && valueHasStep(inst.program, predicate)
}

// Whether a compiled instruction's program uses the given primitive (optionally
// matching `predicate` on that step).
export function programHasOp(
  instruction: unknown,
  op: string,
  predicate: ((step: StepRecord) => boolean) | null = null,
): boolean {
  return programHasStep(instruction, (step) =>
    step.op === op && (predicate === null || predicate(step)))
}

// Whether a compiled instruction's program reads this slot of the
// instruction ({ slot }): the field it fills is then the program's input.
export function programReadsSlot(instruction: unknown, slot: string): boolean {
  const inst = instruction as StepRecord | null | undefined
  if (inst?.type !== 'effectProgram') return false
  const visit = (value: unknown): boolean => Array.isArray(value) ? value.some(visit)
    : value !== null && typeof value === 'object' && (value as StepRecord).type !== 'effectProgram'
      && ((value as StepRecord).slot === slot && Object.keys(value).every((key) => key === 'slot' || key === 'else')
        || Object.values(value).some(visit))
  return visit(inst.program)
}

// Whether an effect program sets this mark anywhere.
export function programHasMark(instruction: unknown, mark: string): boolean {
  return programHasOp(instruction, 'mark', (step) => step.mark === mark)
}

// Semantic instruction predicates — inspect `effectProgram` ops directly so
// runtime code does not depend on legacy `.clause` tags, while still accepting
// raw legacy instruction shapes.
export function isDestroyPermanentInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'destroyPermanent'
    || programHasOp(instruction, 'destroy', (step) => step.creaturesOnly !== true)
}

export function isExilePermanentInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'exilePermanent'
    || programHasOp(instruction, 'move', (step) => step.to === 'exile' && step.creature !== true)
}

export function isDestroyCreatureInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'destroyCreature'
    || programHasOp(instruction, 'destroy', (step) => step.creaturesOnly === true)
}

export function isExileCreatureInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'exileCreature'
    || programHasOp(instruction, 'move', (step) => step.to === 'exile' && step.creature === true)
}

export function isCreateTokensInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'createTokens' || programHasOp(instruction, 'createTokens')
}

export function isDealDamageToEachOpponentInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'dealDamageToEachOpponent'
    || programHasStep(instruction, (step) =>
      (step.do === 'forEach' && step.players?.set === 'opponents'
        && valueHasStep(step.body, (inner) => inner.op === 'dealDamage'))
      || (step.op === 'dealDamage' && (step.players === 'opponents' || step.players?.set === 'opponents')))
}

export function isDealDamageInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'dealDamage'
    || (programHasOp(instruction, 'dealDamage') && !isDealDamageToEachOpponentInstruction(instruction))
}

export function isGainLifeInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'gainLife' || programHasOp(instruction, 'gainLife')
}

export function isLoseLifeInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'loseLife'
    || inst?.type === 'loseLifeEachOpponent'
    || programHasOp(instruction, 'loseLife')
}

export function isSearchLibraryInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'searchLibraryForCard'
    || programHasOp(instruction, 'searchLibrary', (step) => step.fromInstruction === true)
}

export function isAddCounterInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'addCounter' || programHasOp(instruction, 'addCounters')
}

export function isReturnGraveyardToHandInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'returnCardFromGraveyardToHand'
    || programHasOp(instruction, 'returnGraveyardCardToHand')
}

export function isCounterStackObjectInstruction(instruction: unknown): boolean {
  const inst = instruction as StepRecord | null | undefined
  return inst?.type === 'counterStackObject' || programHasOp(instruction, 'counter')
}
