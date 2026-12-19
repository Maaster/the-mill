// Read the target choice of a triggered or activated ability (an engine
// decision run as a procedure on the stack object) in the shape tests check:
// the request the rules made (target kind, limits) and the offered targets.

type Option = { value?: string, label?: string, id?: string, name?: string, seatId?: number }
type Pending = {
  kind?: string
  chooserSeatId?: number
  procedureId?: string
  decision?: { type?: string, options?: Option[] }
} | null | undefined
type Game = { pendingKeywordChoice?: Pending, pendingProcedure?: unknown, [key: string]: unknown }
type Request = {
  instructionIndex?: number
  targetKind?: string
  targetNoncreature?: boolean
  optionalSelection?: boolean
  maxTargets?: number
  minimumTargets?: number
  onePerController?: boolean
  singleGraveyard?: boolean
  candidateCards?: { id: string, seatId: number }[]
  candidateSeatIds?: number[]
}

function request(game: Game): Request | undefined {
  const procedure = game.pendingProcedure as {
    stackObjectId?: string
    continuation?: { frames?: { steps?: { mark?: string, data?: { request?: Request } }[] }[] }
  } | undefined
  const step = procedure?.continuation?.frames?.[0]?.steps
    ?.find((item) => item.mark === 'triggerTargetChosen' || item.mark === 'triggerTargetsChosen')
  return step?.data?.request
}

// The open target choice, or undefined when none is open.
export function triggerTargetView(game: Game) {
  const pending = game.pendingKeywordChoice
  const asked = request(game)
  if (!pending?.decision || !asked) return undefined
  const procedure = game.pendingProcedure as { stackObjectId?: string }
  const multiple = pending.decision.type === 'chooseObjects'
  const names = new Map((pending.decision.options ?? []).map((option) => multiple
    ? [option.id, option.name]
    : [option.value, String(option.label ?? '').replace(/ \(Seat \d+\)$/, '')]))
  return {
    kind: multiple ? 'triggerTargets' : 'triggerTarget',
    chooserSeatId: pending.chooserSeatId,
    stackObjectId: procedure?.stackObjectId,
    ...asked,
    candidateCards: (asked.candidateCards ?? []).map((card) => ({ ...card, name: names.get(card.id) })),
    candidateSeatIds: asked.candidateSeatIds ?? [],
    optionalSelection: asked.optionalSelection === true,
  }
}

// The ids of the cards offered as targets.
export function targetCardIds(game: Game) {
  return triggerTargetView(game)?.candidateCards.map((card) => card.id)
}
