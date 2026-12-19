// The target groups of a spell a client casts or an ability it activates (601.2c, 602.2b, engine/target-groups.mjs), offered one at a time: a later group's
// legal targets depend on the earlier choices ("another target creature that player controls"), so the server lists them.
// The client adds its choice to `targets.targetGroups` and sends the cast again; nothing happens until every group is chosen.

import { spellOrPermanentTarget } from './modal-and-spell-targets.mjs'
import { candidateIds, chooseTargetGroups, counted } from './target-groups.mjs'

// Whether a request names no target at all in the fields `offerDeclaredTargets` fills.
export const namesNoTarget = (targets) => ['stackObjectId', ...Object.values(TARGET_FIELDS), 'targetCardIds', 'targetSeatIds']
  .every((field) => targets?.[field] === undefined)

const listKey = (declaration) => declaration.stackObjectId !== undefined ? 'stackObjectIds' : declaration.seatId !== undefined ? 'seatIds' : 'cardIds'

// A spell-or-permanent target (115.1, engine/b25-targeting-modal.mjs) is offered the same way, as one group whose candidates are the
// legal permanents and the legal spells: the client's own pickers list only one of them. Also the other single targets of a spell one
// of whose modes has such a target. `chosen`: the groups given so far. Returns { choice }, { error } or the chosen { target }:
// { cardId } / { stackObjectId } / { seatId }.
export function singleTargetGroup(seats, turnState, declaration, chosen, isLegal, { object = 'spell' } = {}) {
  if (!Array.isArray(chosen) || chosen.length > 1) return { error: `Choose one target of the kind this ${object} requires.` }
  if (chosen.length === 1) {
    const given = chosen[0]
    const keys = given && typeof given === 'object' ? Object.keys(given) : []
    return keys.length === 1 && ['cardId', 'stackObjectId', 'seatId'].includes(keys[0]) && declaration[keys[0]] !== undefined
      ? { target: given } : { error: `Choose one target of the kind this ${object} requires.` }
  }
  const { cardId: _card, seatId: _seat, stackObjectId, ...requirements } = declaration
  const cards = { ...declaration, stackObjectId: undefined }
  const candidates = [...candidateIds(seats, turnState, { id: null }, cards),
    ...(stackObjectId === undefined ? [] : candidateIds(seats, turnState, { id: null }, { stackObjectId }))]
    .filter(({ value }) => isLegal({ ...requirements, ...value })).map(({ value, name, seatId }) => ({ value, name, seatId }))
  return candidates.length === 0 ? { error: `There are not enough legal targets for this ${object}.` }
    : { choice: { index: 0, total: 1, min: 1, max: 1, candidates } }
}
// Whether the server offers the targets of a spell without target groups that way: its one target, or a mode's, is a spell or a permanent.
export const offersSpellOrPermanent = (targetLists) => targetLists.some((targets) => targets.length === 1 && spellOrPermanentTarget(targets[0]))

// The next group to choose after `chosen`: null when none is left, { error } when an earlier choice is wrong or the group has too few
// legal targets, else { choice: { index, total, listKey?, min, max, candidates: [{ value, name, seatId }] } } (`listKey`: a counted group).
export function nextSpellTargetGroup(seats, turnState, declarations, chosen, isLegal, { xValue = 0, object = 'spell' } = {}) {
  if (!Array.isArray(chosen)) return { error: 'Choose the targets of each target group in order.' }
  const index = chosen.length
  if (index >= declarations.length) return null
  const earlier = chooseTargetGroups(seats, declarations.slice(0, index), chosen, isLegal, { xValue })
  if (earlier.error) return earlier
  const declaration = declarations[index]
  const isCounted = counted(declaration)
  const x = Number.isSafeInteger(xValue) && xValue >= 0 ? xValue : 0
  const probe = isCounted ? { ...declaration, minTargets: 0, xTargets: undefined } : declaration
  const candidates = candidateIds(seats, turnState, { id: null }, declaration).filter(({ value }) => {
    const given = isCounted ? { [listKey(declaration)]: Object.values(value) } : value
    return !chooseTargetGroups(seats, [...declarations.slice(0, index), probe], [...chosen, given], isLegal, { xValue }).error
  }).map(({ value, name, seatId }) => ({ value, name, seatId }))
  const min = !isCounted ? declaration.minTargets ?? 1 : declaration.xTargets === 'exactly' ? x : declaration.minTargets ?? 0
  const limit = !isCounted ? 1 : declaration.xTargets ? Math.min(declaration.maxTargets, x) : declaration.maxTargets
  if (candidates.length < min || limit < min) return { error: `There are not enough legal targets for this ${object}.` }
  return { choice: { index, total: declarations.length, ...(isCounted ? { listKey: listKey(declaration) } : {}),
    min, max: Math.min(limit, candidates.length), candidates } }
}

// The declared targets of a spell, a mode or a keyword ability the client has no picker of its own for (a card in a graveyard, modes that
// target different kinds, a mode of two targets, every mode of an entwined spell): offered one at a time the same way, and turned into the
// target fields the cast or activation reads. `chosen`: one value per declaration (the client's `targetGroups`).
const TARGET_FIELDS = { targetCard: 'targetCardId', targetSeat: 'targetSeatId', secondTargetCard: 'secondTargetCardId', secondTargetSeat: 'secondTargetSeatId',
  thirdTargetCard: 'thirdTargetCardId', thirdTargetSeat: 'thirdTargetSeatId', targetStackObjectId: 'stackObjectId' }
// What a declaration says about how many are chosen, beside what each must be.
const COUNT_KEYS = ['minTargets', 'maxTargets', 'kickedTargets', 'kickedMinTargets', 'divideAmount', 'divideAmongUpTo', 'xTargets', 'maxTargetsCount', 'exactTargetsCount',
  'onePerController', 'differentControllers', 'sameController', 'maxTotalManaValue', 'maxTotalPower', 'differentNames', 'differentManaValues']
const withoutCount = (declaration) => Object.fromEntries(Object.entries(declaration).filter(([key]) => !COUNT_KEYS.includes(key)))

// { choice } for the next target, { error }, or { targets } (targetCardId, secondTargetCardId, targetCardIds, divisions, ...) once all are chosen.
// `costPaid`: the cost a `kickedTargets` count depends on is paid; `countLimit(declaration)`: a limit counted as it is cast; `divideAmount`: resolved.
export function offerDeclaredTargets(seats, turnState, declared, chosen, isLegal,
  { xValue = 0, costPaid = false, countLimit = () => Number.POSITIVE_INFINITY, divideAmount, object = 'spell' } = {}) {
  if (!Array.isArray(chosen) || chosen.length > declared.length) return { error: 'Choose the targets in order.' }
  // A lone declaration with a range is a list of targets; beside another one, "up to one" is a single target that may be left out.
  const isList = declared.length === 1 && Number.isSafeInteger(declared[0].maxTargets)
  const singles = declared.map((declaration) => ({ ...withoutCount(declaration), minTargets: 0 }))
  if (chosen.length < declared.length) {
    const index = chosen.length
    const declaration = declared[index]
    const x = Number.isSafeInteger(xValue) && xValue >= 0 ? xValue : 0
    const paid = costPaid && Number.isSafeInteger(declaration.kickedTargets)
    const min = paid ? declaration.kickedMinTargets ?? declaration.kickedTargets
      : declaration.xTargets === 'exactly' ? x
        : declaration.xTargets === 'upTo' ? declaration.minTargets ?? 0
          : declaration.minTargets ?? 1
    const limit = Math.min(paid ? declaration.kickedTargets : declaration.xTargets ? Math.min(declaration.maxTargets, x) : declaration.maxTargets ?? 1,
      declaration.maxTargetsCount === undefined ? Number.POSITIVE_INFINITY : countLimit(declaration), divideAmount ?? Number.POSITIVE_INFINITY)
    const candidates = limit < 1 ? [] : candidateIds(seats, turnState, { id: null }, declaration)
      .filter(({ value }) => !chooseTargetGroups(seats, singles.slice(0, index + 1), [...chosen, value], isLegal, { xValue: x }).error)
      .map(({ value, name, seatId }) => ({ value, name, seatId }))
    if (candidates.length < min || limit < min) return { error: `There are not enough legal targets for this ${object}.` }
    return { choice: { index, total: declared.length, ...(isList ? { listKey: declaration.cardId === undefined ? listKey(declaration) : 'cardIds' } : {}),
      min, max: Math.min(limit, candidates.length), ...(divideAmount === undefined ? {} : { divideAmount }), candidates } }
  }
  if (isList) {
    const given = chosen[0] ?? {}
    if (typeof given !== 'object') return { error: 'Choose the targets in order.' }
    return { targets: { targetCardIds: given.cardIds ?? [], ...(given.seatIds === undefined ? {} : { targetSeatIds: given.seatIds }),
      ...(given.divisions === undefined ? {} : { divisions: given.divisions }) } }
  }
  const checked = chooseTargetGroups(seats, singles, chosen, isLegal)
  if (checked.error) return checked
  return { targets: Object.fromEntries(declared.flatMap((declaration, index) => {
    const value = chosen[index]
    if (!value) return []
    const slot = value.cardId !== undefined ? declaration.cardId : value.seatId !== undefined ? declaration.seatId : declaration.stackObjectId
    return [[TARGET_FIELDS[slot], value.cardId ?? value.seatId ?? value.stackObjectId]]
  })) }
}
