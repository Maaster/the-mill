// Combat and turn-step helpers for two-seat authored-card tests: drives real combat (declare attackers, blocks, damage) and the stack.
import { expect } from 'vitest'
import '../../server/engine/index.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../../server/card-rules.mjs'

// Resolve the stack, answering each pending choice with `answers` in order (a value, `a,b` for several, or the first option).
export function drain(game: any, answers: string[] = []) {
  const queue = [...answers]
  for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
    const choice = game.state.pendingKeywordChoice
    if (choice) {
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
      const wanted = queue.shift()
      game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0] ?? 'yes' })
    } else game.resolve()
  }
}

export const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)

const replaceState = (game: any, next: any) => {
  for (const key of Object.keys(game.state)) delete game.state[key]
  Object.assign(game.state, next)
}

export const applyTurn = (game: any, result: any) => {
  expect(result.ok, result.error).toBe(true)
  if (result.turnState && result.turnState !== game.state) replaceState(game, result.turnState)
  return result
}

export const pass = (game: any, seatId: number) => applyTurn(game, passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities))

export const advance = (game: any, step: string, activeSeatId = 1) => {
  game.state.step = step
  game.state.activeSeatId = activeSeatId
  game.state.prioritySeatId = activeSeatId
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
  expect(next.ok, next.error).toBe(true)
  replaceState(game, next.turnState)
  return next
}

// Moves the game one real step on (e.g. untap to upkeep, upkeep to draw) without refreshing continuous effects first.
export const nextStep = (game: any, step: string, activeSeatId: number) => {
  game.state.step = step
  game.state.activeSeatId = activeSeatId
  game.state.prioritySeatId = activeSeatId
  const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
  expect(next.ok, next.error).toBe(true)
  replaceState(game, next.turnState)
  return next
}

// Advances from postcombat main phase into the end step so end-step triggers are queued on the stack.
export function toEndStep(game: any) {
  const end: any = advanceCombatStep(game.seats, { ...game.state, step: 'postcombatMain' }, getBattlefieldTriggeredAbilities)
  expect(end.ok, end.error).toBe(true)
  Object.assign(game.state, end.turnState)
}

// Declares attackers directly in the declareAttackers step for the current active seat (without advancing from beginningOfCombat).
export const declareAttackersDirect = (game: any, ids: string[], defender = 2) => {
  game.state.step = 'declareAttackers'
  game.state.attackers = []
  game.state.blockers = []
  delete game.state.attackersFinalized
  refreshBattlefieldRuleEffects(game.seats, game.state)
  for (const id of ids) {
    const result: any = declareAttacker(game.seats, game.state, game.state.activeSeatId, id, defender)
    expect(result.ok, result.error).toBe(true)
  }
  game.state.passedPrioritySeatIds = []
  for (const seatId of [game.state.activeSeatId, defender]) {
    const next: any = passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    if (next.turnState) replaceState(game, next.turnState)
  }
}

// Declares the creatures as attackers of seat 2 in a real declare attackers step (the attack triggers go on the stack).
export const attack = (game: any, ...ids: string[]) => attackAs(game, 1, ...ids)

// The same for the creatures of `seatId` (1 or 2), attacking the other seat.
export const attackAs = (game: any, seatId: number, ...ids: string[]) => {
  const other = seatId === 1 ? 2 : 1
  advance(game, 'beginningOfCombat', seatId)
  expect(game.state.step).toBe('declareAttackers')
  game.state.attackers = []
  game.state.blockers = []
  for (const id of ids) applyTurn(game, declareAttacker(game.seats, game.state, seatId, id, other))
  pass(game, seatId)
  pass(game, other)
}

// The creature of `seatId` attacking the planeswalker or battle `defenderCardId` of the other seat.
export const attackPlaneswalkerAs = (game: any, seatId: number, id: string, defenderCardId: string) => {
  const other = seatId === 1 ? 2 : 1
  advance(game, 'beginningOfCombat', seatId)
  game.state.attackers = []
  game.state.blockers = []
  applyTurn(game, declareAttacker(game.seats, game.state, seatId, id, other, undefined, undefined, defenderCardId))
  pass(game, seatId)
  pass(game, other)
}

const resolveDamage = (game: any) => {
  const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
  expect(damage.ok, damage.error).toBe(true)
  Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
}

// Passes priority until the turn reaches `step`, stopping at a pending choice or a non-empty stack.
export const runTo = (game: any, step: string, _activeSeatId?: number) => {
  for (let guard = 0; guard < 60 && game.state.step !== step; guard += 1) {
    if (game.state.pendingKeywordChoice || game.state.stack.length) return
    if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) resolveDamage(game)
    else pass(game, game.state.prioritySeatId)
  }
}

// Moves to the damage step (`firstStrikeDamage` or `combatDamage`) and deals its combat damage; its triggers go on the stack.
export const dealCombatDamage = (game: any, step = 'combatDamage') => {
  runTo(game, step)
  expect(game.state.step).toBe(step)
  resolveDamage(game)
}

// A creature that was put onto the battlefield by a cast can attack: it has been there since the turn began.
export const ready = (game: any, id: string) => {
  game.onBattlefield(1, id).enteredTurnNumber = 0
  game.state.cardsEnteredOrChangedControlThisTurn = (game.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((entry: string) => entry !== id)
}

// Both players pass in the declare blockers step: attackers that were not blocked trigger.
export const finishBlocks = (game: any) => {
  runTo(game, 'declareBlockers')
  const active = game.state.activeSeatId
  pass(game, active)
  pass(game, active === 1 ? 2 : 1)
}

export const block = (game: any, blockerId: string, attackerId: string, seatId = 2) => {
  const blocked: any = declareBlocker(game.seats, game.state, seatId, blockerId, attackerId)
  expect(blocked.ok, blocked.error).toBe(true)
}

// Moves to the declare blockers step with the attackers declared by `attack`, so blocks can be declared.
export const toBlockers = (game: any) => { runTo(game, 'declareBlockers') }

// Passes priority through the declare blockers step, resolving the block triggers (with `answers`), up to the combat damage step.
export const settleBlocks = (game: any, answers: string[] = []) => {
  for (let guard = 0; guard < 30 && game.state.step === 'declareBlockers'; guard += 1) {
    if (game.state.stack.length || game.state.pendingKeywordChoice) drain(game, answers)
    else pass(game, game.state.prioritySeatId)
  }
  drain(game, answers)
}

// From the combat damage step to the end of combat step, resolving every trigger on the way.
export const settleToEndOfCombat = (game: any, answers: string[] = []) => {
  dealCombatDamage(game)
  for (let guard = 0; guard < 30 && game.state.step !== 'endOfCombat'; guard += 1) {
    if (game.state.stack.length || game.state.pendingKeywordChoice) drain(game, answers)
    else pass(game, game.state.prioritySeatId)
  }
  drain(game, answers)
}
