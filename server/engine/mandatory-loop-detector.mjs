// CR 104.4b & CR 733.4: Mandatory loop draw detection.
// If a game enters a loop of mandatory actions, repeating a sequence of events with no
// optional stopping choice (and no multi-target choice capable of breaking the cycle),
// the game ends in a draw.

const LOOP_STATE = new WeakMap()

function getTracker(turnState) {
  if (!turnState || typeof turnState !== 'object') return null
  let tracker = LOOP_STATE.get(turnState)
  if (!tracker) {
    tracker = { counts: new Map(), stepsSinceReset: 0 }
    LOOP_STATE.set(turnState, tracker)
  }
  return tracker
}

export function resetMandatoryLoopTracker(turnState) {
  if (!turnState || typeof turnState !== 'object') return
  LOOP_STATE.set(turnState, { counts: new Map(), stepsSinceReset: 0 })
}

// Returns true if a pending choice gives any player a legal optional decline or >= 2 distinct
// object/player/mode targets that could break a mandatory cycle.
// Choices like choosing a color or creature type (Painter's Servant, Vanquisher's Banner) or
// selecting the sole legal graveyard target (Animate Dead when only Worldgorger Dragon exists)
// cannot stop the loop and do NOT reset the tracker.
export function notePendingChoiceForLoopDetector(turnState, pendingChoice) {
  if (!turnState || !pendingChoice) return
  const dec = pendingChoice.decision ?? pendingChoice
  const type = dec?.type ?? pendingChoice.kind
  if (type === 'castOffer' || type === 'yesNo' || type === 'may') {
    resetMandatoryLoopTracker(turnState)
    return
  }
  const opts = dec?.options ?? pendingChoice.options ?? []
  if (Array.isArray(opts)) {
    const hasDecline = opts.some((o) => {
      const v = String(o?.value ?? o?.id ?? '').toLowerCase()
      const l = String(o?.label ?? o?.name ?? '').toLowerCase()
      return v === 'decline' || v === 'no' || v === 'none'
        || l === 'decline' || l === 'choose no mode'
    })
    if (hasDecline) {
      resetMandatoryLoopTracker(turnState)
      return
    }
  }
  if (type === 'chooseObjects') {
    const min = Number.isSafeInteger(dec?.min) ? dec.min : 1
    if (min === 0 && opts.length > 0) {
      resetMandatoryLoopTracker(turnState)
      return
    }
    if (opts.length > 1 && min < opts.length) {
      resetMandatoryLoopTracker(turnState)
      return
    }
  }
  if (type === 'choosePlayer' && opts.length > 1) {
    resetMandatoryLoopTracker(turnState)
  }
}

function boardSignature(seats, turnState) {
  const top = (turnState.stack ?? []).at(-1)
  if (!top || top.kind === 'spell') return null
  const seatParts = (seats ?? [])
    .filter((s) => s && !s.isEliminated)
    .map((s) => {
      const bf = (s.battlefieldCards ?? [])
        .filter((c) => c && c.isToken !== true)
        .map((c) => `${c.id}@${c.attachedToCardId ?? c.attachedToGraveyardCardId ?? ''}`)
        .sort()
        .join(',')
      const gy = (s.graveyardCards ?? []).filter((c) => c && c.isToken !== true).map((c) => c.id).sort().join(',')
      const ex = (s.exileCards ?? []).filter((c) => c && c.isToken !== true).map((c) => c.id).sort().join(',')
      const hd = (s.handCards ?? []).map((c) => c.id).sort().join(',')
      const tokCount = (s.battlefieldCards ?? []).filter((c) => c?.isToken === true).length
      return `S${s.id}:L${s.lifeTotal}:P${s.poisonCounters ?? 0}:D${(s.mainDeck ?? []).length}:T${tokCount}:B[${bf}]:G[${gy}]:E[${ex}]:H[${hd}]`
    })
    .join('|')
  const topKey = `${top.kind}:${top.sourceCardId ?? ''}:${top.label ?? ''}`
  return `${topKey}||${seatParts}`
}

export function checkMandatoryLoopAfterResolution(seats, turnState, events) {
  if (!turnState || turnState.gameOver) return false
  if (turnState.pendingKeywordChoice || turnState.pendingProcedure) {
    notePendingChoiceForLoopDetector(turnState, turnState.pendingKeywordChoice)
    return false
  }
  if (!Array.isArray(turnState.stack) || turnState.stack.length === 0) {
    resetMandatoryLoopTracker(turnState)
    return false
  }
  const tracker = getTracker(turnState)
  if (!tracker) return false
  tracker.stepsSinceReset += 1
  const sig = boardSignature(seats, turnState)
  if (!sig) return false
  const stackLen = turnState.stack.length
  const prev = tracker.counts.get(sig)
  if (!prev) {
    tracker.counts.set(sig, { count: 1, minStackLen: stackLen, lastStackLen: stackLen })
    return false
  }
  // Only count as a self-replenishing cycle if the stack hasn't strictly shrunk since the previous visit.
  if (stackLen < prev.lastStackLen) {
    prev.lastStackLen = stackLen
    return false
  }
  prev.count += 1
  prev.lastStackLen = stackLen
  if (prev.count >= 4) {
    turnState.gameOver = true
    turnState.gameDrawn = true
    turnState.winnerSeatId = null
    turnState.stack = []
    turnState.pendingKeywordChoice = null
    turnState.pendingProcedure = null
    if (Array.isArray(events)) {
      events.push({ type: 'game-drawn', reason: 'mandatory-loop' })
    }
    resetMandatoryLoopTracker(turnState)
    return true
  }
  return false
}
