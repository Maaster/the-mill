import { withChosenControllers } from '../rules-stack/declared-targets.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../rules-characteristics.mjs'
import { publicCardName, publicStackObjectName } from './filters.mjs'
import { spellOrPermanentTarget } from './modal-and-spell-targets.mjs'
import { UNFILLED_PLACEHOLDERS } from './schema.mjs'
// B5: target groups (601.2c, 115.3, 608.2b). A spell whose effect programs
// declare two to four target words, at least one of them counted ("up to two
// target nonland permanent cards ..., then ... up to two target land cards")
// or tied to another target ("another target creature that player controls",
// "up to three target cards from their graveyard" beside "target player").
//
// Each declaration is one group, named by its slot: `cardId` ('targetCard',
// 'secondTargetCard', 'thirdTargetCard'), `seatId` ('targetSeat',
// 'secondTargetSeat') or `stackObjectId` ('targetStackObjectId'). A group with
// `maxTargets` is counted; one without is a single target (optional with
// `minTargets: 0`). The caster names them as `targets.targetGroups`, one entry
// per declaration in order: `{ cardIds }` / `{ stackObjectIds }` for a counted
// group, `{ cardId }` / `{ seatId }` / `{ stackObjectId }` for a single one,
// `null` for an optional one left unchosen.
//
// Cross-group requirements (checked as the targets are chosen, and kept as
// concrete target requirements so they are checked again on resolution):
// - `requireControllerSlot: <slot>`: controlled by the chosen player of that
//   slot, or by the controller of the chosen permanent of that slot.
// - `requireOwnerSlot: <slot>`: a card in the graveyard of that slot's player.
// - `requireDifferentTarget: true`: not an object chosen for an earlier group.
// On a counted group: `sameController`, `onePerController` (as for counted
// targets), and `differentNames` ("with different names").
//
// The resolved instruction's slots: a single card fills `targetCardId` /
// `secondTargetCardId` / `thirdTargetCardId`, a player `targetSeatId` /
// `secondTargetSeatId`, a spell `targetStackObjectId`; a counted group fills
// the list slot `targetCardIds` / `secondTargetCardIds` / `thirdTargetCardIds`
// / `targetStackObjectIds`. The instruction carries `targetGroups: true`; on
// resolution each illegal target is dropped and the rest still happen (608.2b).

export const GROUP_SINGLE_SLOTS = Object.freeze({
  targetCard: 'targetCardId', secondTargetCard: 'secondTargetCardId', thirdTargetCard: 'thirdTargetCardId', fourthTargetCard: 'fourthTargetCardId',
  // B25: a fifth group ("up to one target artifact card, ..., and up to one target planeswalker card"; one per color).
  fifthTargetCard: 'fifthTargetCardId',
  targetSeat: 'targetSeatId', secondTargetSeat: 'secondTargetSeatId', targetStackObjectId: 'targetStackObjectId',
})
export const GROUP_LIST_SLOTS = Object.freeze({
  targetCard: 'targetCardIds', secondTargetCard: 'secondTargetCardIds', thirdTargetCard: 'thirdTargetCardIds',
  targetStackObjectId: 'targetStackObjectIds',
  // A13: a counted group of players ("tap up to two target creatures. Up to two target players each draw a card"), named `{ seatIds }`.
  targetSeat: 'targetSeatIds',
})
// Declaration keys the group code reads (not target requirements for isLegalTarget).
const GROUP_KEYS = new Set(['cardId', 'seatId', 'stackObjectId', 'minTargets', 'maxTargets', 'sameController', 'onePerController', 'differentControllers', 'targetGroup', 'xTargets',
  'divideAmount', 'divideAmongUpTo', 'divideUpTo',
  'differentNames', 'differentManaValues', 'equalToughness', 'requireManaValueAtMostX', 'requireManaValueEqualToX', 'requireManaValueEqualToXPlusOne', 'requireManaValueAtMostFirstTarget', 'mutualController', 'requireControllerSlot', 'requireOwnerSlot', 'requireOtherControllerSlot', 'requireDifferentTarget'])
export const CROSS_GROUP_KEYS = Object.freeze(['requireControllerSlot', 'requireOwnerSlot', 'requireOtherControllerSlot', 'differentNames', 'requireManaValueAtMostFirstTarget'])

function slotOf(declaration) {
  return declaration.cardId ?? declaration.stackObjectId ?? declaration.seatId
}

// A `where` naming another target's slot ({ slot: 'targetCardId' }: "two target creatures that share no creature types").
function hasSlotRef(value) {
  if (Array.isArray(value)) return value.some(hasSlotRef)
  if (!value || typeof value !== 'object') return false
  if (typeof value.slot === 'string' && Object.keys(value).length === 1) return true
  return Object.values(value).some(hasSlotRef)
}
// The `where` without the slot comparisons a plain pair already fills (declared-targets: "share a card / creature type").
const PAIRED_WHERE_SLOTS = ['sharesCardTypeWith', 'sharesPermanentTypeWith', 'sharesCreatureTypeWith']
function pairedWhereRemoved(where) {
  if (!where || typeof where !== 'object') return where
  return Object.fromEntries(Object.entries(where).filter(([key]) => !PAIRED_WHERE_SLOTS.includes(key)))
}
function withSlots(value, ids) {
  if (Array.isArray(value)) return value.map((entry) => withSlots(entry, ids))
  if (!value || typeof value !== 'object') return value
  if (typeof value.slot === 'string' && Object.keys(value).length === 1) return ids.get(value.slot) ?? value
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withSlots(entry, ids)]))
}

export function counted(declaration) {
  return Number.isSafeInteger(declaration.maxTargets) && !(declaration.maxTargets === 1 && declaration.minTargets === 0)
}

// The declarations as groups, or null when the declared targets are not a
// target group (one target, a plain pair, or a shape another path owns).
// `anyTargets`: any two to four targets (an activated ability, whose targets all go through the groups).
export function targetGroupDeclarations(declared, { anyTargets = false, allowDivide = false } = {}) {
  // A12: one counted group of spells ("copy any number of target instant and/or sorcery spells") is a group of its own.
  const countedSpells = Array.isArray(declared) && declared.length === 1 && declared[0]?.stackObjectId !== undefined && counted(declared[0])
  // B25: one counted card group marked `targetGroup` ("any number of target ... cards in graveyards. ... the total mana value of those cards"):
  // its program runs once over all the targets (the list slot), not once per target.
  const countedCards = Array.isArray(declared) && declared.length === 1 && declared[0]?.cardId === 'targetCard' && declared[0].targetGroup === true
    && counted(declared[0]) && declared[0].seatId === undefined && declared[0].xTargets === undefined
  if (!Array.isArray(declared) || declared.length < 2 && !countedSpells && !countedCards || declared.length > 5) return null
  if (countedSpells) return slotOf(declared[0]) === 'targetStackObjectId' ? declared : null
  if (countedCards) return declared
  // Four targets ("up to one target creature card, up to one target Mount card, ..."): a plain pair takes at most three.
  // B25: or a declaration marked `targetGroup` ("put X counters on target creature you control. Then counter up to one target spell").
  if (!anyTargets && declared.length < 4 && !declared.some((target) => counted(target) || target.targetGroup === true || CROSS_GROUP_KEYS.some((key) => target[key] !== undefined)
    || hasSlotRef(pairedWhereRemoved(target.where)))) return null
  const slots = declared.map(slotOf)
  if (slots.some((slot) => !Object.hasOwn(GROUP_SINGLE_SLOTS, slot)) || new Set(slots).size !== slots.length) return null
  if (declared.some((target) => (!allowDivide && target.divideAmount !== undefined) || target.xTargets !== undefined && !counted(target)
    || target.kickedTargets !== undefined || target.maxTargetsCount !== undefined
    // A13: a counted group of players only in the first player slot, with a card group beside it (not "any target").
    || counted(target) && target.seatId !== undefined && (target.seatId !== 'targetSeat' || target.cardId !== undefined)
    || target.cardId !== undefined && target.stackObjectId !== undefined)) return null
  return declared
}

function requirementsOf(declaration) {
  return Object.fromEntries(Object.entries(declaration).filter(([key]) => !GROUP_KEYS.has(key)))
}

function cardHolder(seats, cardId) {
  const found = findBattlefieldCard(seats, cardId)
  if (found) return { seatId: found.seat.id, card: found.card, zone: 'battlefield' }
  for (const seat of seats) {
    for (const zone of ['graveyardCards', 'exileCards', 'handCards']) {
      const card = (seat[zone] ?? []).find((item) => item.id === cardId)
      if (card) return { seatId: seat.id, card, zone }
    }
  }
  return null
}

function identity(target) {
  if (typeof target.stackObjectId === 'string') return `stack:${target.stackObjectId}`
  if (typeof target.cardId === 'string') return `card:${target.cardId}`
  return `seat:${target.seatId}`
}

// Validate the chosen groups. `isLegal(target)`: the engine's target check.
// Returns { error } or { groups: [{ declaration, targets: [target] }] }, each
// target a requirement object with its id (cross-group requirements made
// concrete), in declaration order.
// `xValue`: the announced X of a counted group with `xTargets` ("each of X target creatures": 'exactly'; 'upTo').
export function chooseTargetGroups(seats, declarations, chosen, isLegal, { xValue = 0, turnState = null } = {}) {
  if (!Array.isArray(chosen) || chosen.length > declarations.length) return { error: 'Choose the targets of each target group in order.' }
  const groups = []
  const seatOfSlot = new Map()
  // The chosen single objects by slot field, for a `where` naming another target.
  const idOfField = new Map()
  for (const [index, declaration] of declarations.entries()) {
    const slot = slotOf(declaration)
    const given = chosen[index] ?? null
    const requirements = requirementsOf(declaration)
    const isCounted = counted(declaration)
    let ids = []
    if (isCounted) {
      const list = declaration.stackObjectId !== undefined ? given?.stackObjectIds : declaration.seatId !== undefined ? given?.seatIds : given?.cardIds
      if (given !== null && (typeof given !== 'object' || !Array.isArray(list) || Object.keys(given).length !== 1)) {
        return { error: 'Choose the targets of each counted target group as a list.' }
      }
      ids = list ?? []
      const x = Number.isSafeInteger(xValue) && xValue >= 0 ? xValue : 0
      const min = declaration.xTargets === 'exactly' ? x : declaration.minTargets ?? 0
      const max = declaration.xTargets ? Math.min(declaration.maxTargets, x) : declaration.maxTargets
      if (ids.length < min || ids.length > max) {
        return { error: `This target group needs ${min === max ? min : `${min} to ${max}`} targets.` }
      }
      if (!ids.every((id) => declaration.seatId !== undefined ? Number.isSafeInteger(id) : typeof id === 'string' && id.length > 0 && id.length <= 64)
        || new Set(ids).size !== ids.length) {
        return { error: "Choose different objects as this spell's targets." }
      }
    } else if (given !== null) {
      const field = declaration.stackObjectId !== undefined ? 'stackObjectId' : typeof given?.cardId === 'string' ? 'cardId' : 'seatId'
      const value = given?.[field]
      const allowed = field === 'cardId' ? declaration.cardId !== undefined && typeof value === 'string' && value.length <= 64
        : field === 'seatId' ? declaration.seatId !== undefined && Number.isSafeInteger(value)
          : typeof value === 'string' && value.length <= 64
      if (!given || typeof given !== 'object' || !allowed || Object.keys(given).length !== 1) {
        return { error: 'Choose one target of the right kind for each target.' }
      }
      ids = [value]
    } else if ((declaration.minTargets ?? 1) > 0) {
      return { error: "Choose a target for each of this spell's targets." }
    }
    const field = declaration.stackObjectId !== undefined ? 'stackObjectId' : null
    const targets = []
    for (const id of ids) {
      const target = { ...requirements,
        ...(declaration.requireManaValueAtMostX === true && Number.isSafeInteger(xValue) ? { requireManaValueAtMost: xValue } : {}),
        ...(declaration.requireManaValueEqualToX === true && Number.isSafeInteger(xValue) ? { requireManaValue: xValue } : {}),
        ...(declaration.requireManaValueEqualToXPlusOne === true && Number.isSafeInteger(xValue) ? { requireManaValue: xValue + 1 } : {}),
        ...(declaration.requireManaValueAtMostFirstTarget === true && typeof idOfField.get('targetCardId') === 'string'
          ? (() => {
              const firstCard = seats.flatMap((s) => s.battlefieldCards ?? []).find((c) => c.id === idOfField.get('targetCardId'))
              return firstCard ? { requireManaValueAtMost: Number.isSafeInteger(firstCard.cmc) ? firstCard.cmc : 0 } : {}
            })()
          : {}),
        ...(requirements.where ? { where: withSlots(requirements.where, idOfField) } : {}),
        ...(field ? { stackObjectId: id } : typeof id === 'string' ? { cardId: id } : { seatId: id }) }
      if (target.where && hasSlotRef(target.where)) return { error: 'Choose the target this target depends on first.' }
      // "That player controls" / "from their graveyard": the chosen player of the named slot.
      if (declaration.requireControllerSlot !== undefined) {
        const slotCardId = idOfField.get(GROUP_SINGLE_SLOTS[declaration.requireControllerSlot])
        if (typeof slotCardId === 'string') {
          // RV42S (CR 608.2b): when tied to another permanent target, re-check its live controller on resolution.
          target.requireControllerOfCardId = slotCardId
          target.relatedControllerSeatId = seatOfSlot.get(declaration.requireControllerSlot)
        } else {
          const seatId = seatOfSlot.get(declaration.requireControllerSlot)
            ?? (declaration.requireControllerSlot === 'targetCard' ? seatOfSlot.get('targetSeat') : undefined)
          if (!Number.isSafeInteger(seatId)) return { error: 'Choose the target this target depends on first.' }
          target.requireControllerSeatId = seatId
          // (Tied to the chosen player: a new target for that slot ties this one to the new player, engine/new-targets.mjs.)
          target.relatedSeatTarget = true
        }
      }
      if (declaration.requireOwnerSlot !== undefined) {
        const seatId = seatOfSlot.get(declaration.requireOwnerSlot)
        if (!Number.isSafeInteger(seatId)) return { error: 'Choose the target this target depends on first.' }
        target.requireGraveyardOwnerSeatId = seatId
        target.relatedSeatTarget = true
      }
      // "Controlled by different players": not controlled by the controller of that slot's permanent (checked on cast and resolution).
      if (declaration.requireOtherControllerSlot !== undefined) {
        const slotCardId = idOfField.get(GROUP_SINGLE_SLOTS[declaration.requireOtherControllerSlot])
        if (typeof slotCardId === 'string') {
          target.requireOtherControllerOfCardId = slotCardId
          target.relatedControllerSeatId = seatOfSlot.get(declaration.requireOtherControllerSlot)
        }
        const seatId = seatOfSlot.get(declaration.requireOtherControllerSlot)
        if (!Number.isSafeInteger(seatId)) return { error: 'Choose the target this target depends on first.' }
        if (typeof target.cardId === 'string' && cardHolder(seats, target.cardId)?.seatId === seatId) return { error: 'Choose targets controlled by different players.' }
      }
      if (!isLegal(target)) return { error: 'That is not a legal target for this spell.' }
      if (declaration.requireDifferentTarget === true
        && groups.some((group) => group.targets.some((earlier) => identity(earlier) === identity(target)))) {
        return { error: 'Choose different targets.' }
      }
      if (declaration.requireDifferentTarget === true) target.requireDistinctTarget = true
      targets.push(target)
    }
    const holders = targets.filter((target) => typeof target.cardId === 'string').map((target) => cardHolder(seats, target.cardId))
    if (declaration.sameController === true && new Set(holders.map((holder) => holder?.seatId)).size > 1) {
      return { error: "Choose targets from a single player's cards." }
    }
    if (declaration.onePerController === true && new Set(holders.map((holder) => holder?.seatId)).size !== holders.length) {
      return { error: 'Choose no more than one target per player.' }
    }
    if (declaration.differentNames === true && new Set(holders.map((holder) => holder?.card?.name)).size !== holders.length) {
      return { error: 'Choose targets with different names.' }
    }
    if (declaration.differentManaValues === true && !targetsHaveDifferentManaValues(seats, holders.map((holder) => holder?.card?.id))) {
      return { error: 'Choose targets with different mana values.' }
    }
    if (declaration.equalToughness === true && holders.length > 1) {
      const toughnesses = holders.map((holder) => {
        if (!holder?.card) return null
        const ch = deriveCardCharacteristics(holder.card, turnState?.continuousEffects ?? [], seats, turnState)
        return ch.toughness
      })
      if (toughnesses.some((t) => !Number.isSafeInteger(t)) || new Set(toughnesses).size > 1) {
        return { error: 'Choose target creatures with equal toughness.' }
      }
    }
    // The player a later group refers to: a chosen player, or the controller (owner) of a chosen card.
    if (targets.length === 1) {
      const only = targets[0]
      seatOfSlot.set(slot, Number.isSafeInteger(only.seatId) ? only.seatId : cardHolder(seats, only.cardId)?.seatId)
      if (typeof only.cardId === 'string') idOfField.set(GROUP_SINGLE_SLOTS[slot], only.cardId)
    }
    groups.push({ declaration, targets: withChosenControllers(seats, declaration, targets) })
  }
  // RV43S: "two target creatures controlled by the same player": the first one is illegal too when the other changed controller.
  for (const { declaration, targets } of groups) {
    const firstId = declaration.mutualController === true ? targets[0]?.requireControllerOfCardId : undefined
    const first = firstId && groups.flatMap((group) => group.targets).find((target) => target.cardId === firstId)
    if (first) Object.assign(first, { requireControllerOfCardId: targets[0].cardId, relatedControllerSeatId: targets[0].relatedControllerSeatId })
  }
  return { groups }
}

// "With different names" for a counted target alone (the spell's only target word).
export function targetsHaveDifferentNames(seats, cardIds) {
  const names = cardIds.map((cardId) => cardHolder(seats, cardId)?.card?.name)
  return new Set(names).size === names.length
}

// P6.2D: "that each have a different mana value" (Agadeem's Awakening).
export function targetsHaveDifferentManaValues(seats, cardIds) {
  const mvs = cardIds.map((cardId) => {
    const card = cardHolder(seats, cardId)?.card
    return Number.isSafeInteger(card?.cmc) ? card.cmc : Number.isFinite(card?.mana_value) ? card.mana_value : 0
  })
  return new Set(mvs).size === mvs.length
}

// The groups named by the single target fields of a request (an activation):
// `targetCardId` or `targetSeatId` for the first slot, `secondTargetCardId`,
// `targetStackObjectId`, `targetCardIds` for a counted card group.
export function legacyTargetGroups(declarations, request) {
  return declarations.map((declaration) => {
    const slot = slotOf(declaration)
    if (counted(declaration)) return Array.isArray(request.targetCardIds) ? { cardIds: request.targetCardIds } : null
    if (slot === 'targetStackObjectId') return typeof request.targetStackObjectId === 'string' ? { stackObjectId: request.targetStackObjectId } : null
    if (slot === 'targetCard' && typeof request.targetCardId === 'string') return { cardId: request.targetCardId }
    if ((slot === 'targetCard' || slot === 'targetSeat') && Number.isSafeInteger(request.targetSeatId)) return { seatId: request.targetSeatId }
    if (slot === 'secondTargetCard' && typeof request.secondTargetCardId === 'string') return { cardId: request.secondTargetCardId }
    return null
  })
}

// The instruction with its group slots filled (see the header).
// `all`: every program of the ability, also one that declares no target itself.
export function fillTargetGroupSlots(instruction, groups, { all = false } = {}) {
  if (!instruction || instruction.type !== 'effectProgram' || !all && !(Array.isArray(instruction.targets) && instruction.targets.length > 0)) return instruction
  const filled = { ...instruction, targetGroups: true,
    targets: (instruction.targets ?? []).map((target) => Object.fromEntries(Object.entries(target)
      .filter(([key]) => !['minTargets', 'maxTargets', 'sameController', 'onePerController', 'differentControllers', 'targetGroup', 'xTargets', ...CROSS_GROUP_KEYS].includes(key)))) }
  for (const { declaration, targets } of groups) {
    const slot = slotOf(declaration)
    // RV47: cards "from their graveyard": which player target handles them (read by legalTargetGroupInstruction).
    if (declaration.requireOwnerSlot !== undefined) {
      filled.targetsOfPlayerSlot = { ...filled.targetsOfPlayerSlot,
        [counted(declaration) ? GROUP_LIST_SLOTS[slot] : GROUP_SINGLE_SLOTS[slot]]: GROUP_SINGLE_SLOTS[declaration.requireOwnerSlot] }
    }
    if (counted(declaration)) {
      filled[GROUP_LIST_SLOTS[slot]] = targets.map((target) => target.stackObjectId ?? target.cardId ?? target.seatId)
    } else {
      const field = GROUP_SINGLE_SLOTS[slot]
      const only = targets[0]
      const value = only ? only.stackObjectId ?? only.cardId ?? only.seatId : undefined
      // "Any target" in a card slot may be a player: the player fills the slot's seat field.
      if (only && Number.isSafeInteger(only.seatId) && declaration.cardId !== undefined) {
        delete filled[field]
        const seatField = (declaration.seatId && GROUP_SINGLE_SLOTS[declaration.seatId])
          ?? { targetCard: 'targetSeatId', secondTargetCard: 'secondTargetSeatId', thirdTargetCard: 'thirdTargetSeatId' }[slot]
        if (seatField) filled[seatField] = only.seatId
      } else if (value === undefined) delete filled[field]
      else filled[field] = value
    }
  }
  for (const field of [...Object.values(GROUP_SINGLE_SLOTS), ...Object.values(GROUP_LIST_SLOTS), 'thirdTargetSeatId']) {
    if (typeof filled[field] === 'string' && UNFILLED_PLACEHOLDERS.has(filled[field])) delete filled[field]
  }
  return filled
}

// 608.2b on resolution: the instruction without its illegal targets, or null
// when none of its targets is legal (`legal`: a Set of target identities).
export function legalTargetGroupInstruction(instruction, legal) {
  const next = { ...instruction }
  let any = false
  let all = 0
  for (const field of Object.values(GROUP_LIST_SLOTS)) {
    if (!Array.isArray(next[field])) continue
    const prefix = field === 'targetStackObjectIds' ? 'stack' : field === 'targetSeatIds' ? 'seat' : 'card'
    all += next[field].length
    next[field] = next[field].filter((id) => legal.has(`${prefix}:${id}`))
    if (next[field].length > 0) any = true
  }
  for (const field of ['targetCardId', 'secondTargetCardId', 'thirdTargetCardId', 'fourthTargetCardId', 'fifthTargetCardId', 'targetStackObjectId']) {
    if (typeof next[field] !== 'string') continue
    all += 1
    if (legal.has(`${field === 'targetStackObjectId' ? 'stack' : 'card'}:${next[field]}`)) any = true
    else next[field] = 'illegal-target'
  }
  for (const field of ['targetSeatId', 'secondTargetSeatId', 'thirdTargetSeatId']) {
    if (!Number.isSafeInteger(next[field])) continue
    all += 1
    if (legal.has(`seat:${next[field]}`)) any = true
    else next[field] = -1
  }
  // A program that needs all its targets (one creature deals damage to another): none of it happens without one of them.
  if (instruction.requireAllTargets === true && JSON.stringify(next) !== JSON.stringify(instruction)) return null
  // RV47: "target player shuffles up to four target cards from their graveyard": an illegal player does nothing (608.2b), so nothing
  // happens to those cards, although they are still legal targets and the rest of the effect happens.
  for (const [field, seatField] of Object.entries(instruction.targetsOfPlayerSlot ?? {})) {
    if (next[seatField] === -1) next[field] = Array.isArray(next[field]) ? [] : 'illegal-target'
  }
  return any || all === 0 ? next : null
}

// ---- Triggered abilities (603.3d): the groups are asked one after the other as the ability is put on the stack.

// The target groups of a triggered ability not yet asked: two targets of which one is counted or tied to the
// other (a plain pair goes through the paired trigger targets), or three or four targets.
export function triggerTargetGroupDeclarations(stackObject) {
  if (stackObject?.kind !== 'triggeredAbility' || stackObject.targetGroupsDone === true || Array.isArray(stackObject.triggerModes)) return null
  const declared = (stackObject.instructions ?? []).filter((instruction) => instruction?.type === 'effectProgram')
    .flatMap((instruction) => instruction.targets ?? [])
  if (declared.length === 1 && declared[0]?.targetGroup === true) return declared
  // Also a pair a declaration marks as a group (`targetGroup: true`: "destroy target permanent and return target ... card from your graveyard").
  return targetGroupDeclarations(declared, { anyTargets: declared.length >= 3 || declared.some((target) => target.targetGroup === true), allowDivide: true })
}

export function candidateIds(seats, turnState, stackObject, declaration) {
  if (declaration.stackObjectId !== undefined) {
    return (turnState.stack ?? []).filter((item) => item.id !== stackObject.id).map((item) => ({ id: item.id, value: { stackObjectId: item.id },
      name: publicStackObjectName(item), seatId: item.controllerSeatId }))
  }
  const zoneList = (seat) => (declaration.zone === 'graveyard' ? (seat.graveyardCards ?? [])
    : declaration.zone === 'exile' ? (seat.exileCards ?? [])
      : declaration.zone === 'battlefieldOrExile' ? [...(seat.battlefieldCards ?? []), ...(seat.exileCards ?? [])]
        : declaration.zone === 'graveyardOrExile' ? [...(seat.graveyardCards ?? []), ...(seat.exileCards ?? [])]
          : declaration.zone === 'battlefieldOrGraveyard' ? [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? [])]
            : (seat.battlefieldCards ?? []))
  const cards = declaration.cardId === undefined ? [] : seats.flatMap((seat) => zoneList(seat)
    .map((card) => ({ id: card.id, value: { cardId: card.id }, name: publicCardName(card), seatId: seat.id })))
  const players = declaration.seatId === undefined ? [] : seats.filter((seat) => !seat.isEliminated)
    .map((seat) => ({ id: `seat:${seat.id}`, value: { seatId: seat.id }, name: `Seat ${seat.id}`, seatId: seat.id }))
  return [...players, ...cards]
}

// The next group to ask: { remove: true } when a required group has too few legal targets (603.3d), { done: true }
// when every group is chosen, else { index, counted, optional, min, max, candidates: [{ id, name, seatId }] }.
export function nextTriggerTargetGroup(seats, turnState, stackObject, declarations, isLegal) {
  const chosen = Array.isArray(stackObject.targetGroupChoices) ? stackObject.targetGroupChoices : []
  const index = chosen.length
  if (index >= declarations.length) return { done: true }
  const declaration = declarations[index]
  const isCounted = counted(declaration)
  const probe = isCounted ? { ...declaration, minTargets: 0 } : declaration
  const candidates = candidateIds(seats, turnState, stackObject, declaration).filter((candidate) => {
    const given = isCounted ? (candidate.value.stackObjectId ? { stackObjectIds: [candidate.id] } : { cardIds: [candidate.id] }) : candidate.value
    return !chooseTargetGroups(seats, [...declarations.slice(0, index), probe], [...chosen, given], isLegal).error
  })
  const min = isCounted ? declaration.minTargets ?? 0 : (declaration.minTargets ?? 1)
  if (candidates.length < min) return { remove: true }
  return { index, counted: isCounted, optional: min === 0, min, max: isCounted ? Math.min(declaration.maxTargets, candidates.length) : 1,
    onePerController: declaration.onePerController === true, sameController: declaration.sameController === true, candidates }
}

// Record the choice for the next group (`values`: chosen candidate ids; none for a declined optional target).
// When every group is chosen, the ability's programs are filled. Returns an error, or { targets } once done.
export function applyTriggerTargetGroupChoice(seats, turnState, stackObject, declarations, values, isLegal) {
  const chosen = Array.isArray(stackObject.targetGroupChoices) ? stackObject.targetGroupChoices : []
  const declaration = declarations[chosen.length]
  if (!declaration) return { error: 'No target group is waiting.' }
  const ids = (Array.isArray(values) ? values : [values]).filter((value) => typeof value === 'string' && value !== 'decline')
  const given = counted(declaration)
    ? (declaration.stackObjectId !== undefined ? { stackObjectIds: ids } : { cardIds: ids })
    : ids.length === 0 ? null : ids[0].startsWith('seat:') ? { seatId: Number(ids[0].slice(5)) }
      : declaration.stackObjectId !== undefined ? { stackObjectId: ids[0] } : { cardId: ids[0] }
  const next = [...chosen, given]
  const checked = chooseTargetGroups(seats, declarations.slice(0, next.length), next, isLegal)
  if (checked.error) return { error: checked.error }
  stackObject.targetGroupChoices = next
  if (next.length < declarations.length) return {}
  stackObject.targetGroupsDone = true
  delete stackObject.targetGroupChoices
  stackObject.instructions = (stackObject.instructions ?? []).map((instruction) => fillTargetGroupSlots(instruction, checked.groups, { all: true }))
  // P6.3E: a target group with `divideAmount` (e.g. Rhino, Terrible Trampler) expands its divided instruction per chosen target and schedules `pendingDivision`.
  const divideGroup = checked.groups.find((group) => Number.isSafeInteger(group.declaration.divideAmount) && group.declaration.divideAmount > 0)
  if (divideGroup) {
    const slotKey = GROUP_SINGLE_SLOTS[slotOf(divideGroup.declaration)]
    const idx = stackObject.instructions.findIndex((inst) => inst?.type === 'effectProgram'
      && JSON.stringify(inst.program ?? '').includes('"dividedAmount"'))
    if (idx !== -1) {
      const template = stackObject.instructions[idx]
      const expanded = divideGroup.targets.map((target) => ({
        ...structuredClone(template),
        ...(slotKey && target.cardId ? { [slotKey]: target.cardId } : {}),
        ...(divideGroup.targets.length === 1 ? { dividedAmount: divideGroup.declaration.divideAmount } : {}),
      }))
      stackObject.instructions.splice(idx, 1, ...expanded)
      if (divideGroup.targets.length > 1) {
        stackObject.pendingDivision = {
          start: idx,
          amount: divideGroup.declaration.divideAmount,
          labels: divideGroup.targets.map((t) => {
            const found = typeof t.cardId === 'string' ? findBattlefieldCard(seats, t.cardId) : null
            return found ? publicCardName(found.card) : String(t.cardId ?? t.seatId ?? 'Target')
          }),
          upTo: divideGroup.declaration.divideUpTo === true,
        }
      }
    }
  }
  const targets = checked.groups.flatMap((group) => group.targets)
  stackObject.targets = targets
  return { targets }
}

// Whether a set of target groups can be chosen at all (a mode of a trigger offered only then, 700.2a): a choice for every
// required group, each checked against the earlier ones (a backtracking search over the legal candidates).
export function targetGroupsCanBeChosen(seats, turnState, stackObject, declarations, isLegal) {
  const search = (chosen) => {
    const index = chosen.length
    if (index >= declarations.length) return true
    const declaration = declarations[index]
    const isCounted = counted(declaration)
    if (isCounted ? (declaration.minTargets ?? 0) === 0 : declaration.minTargets === 0) {
      if (search([...chosen, isCounted ? (declaration.stackObjectId !== undefined ? { stackObjectIds: [] } : { cardIds: [] }) : null])) return true
    }
    if (isCounted && (declaration.minTargets ?? 0) > 1) {
      // "Two target ...": enough legal candidates (not searched one by one).
      const probe = { ...declaration, minTargets: 0 }
      const legal = candidateIds(seats, turnState, stackObject, declaration).filter((candidate) =>
        !chooseTargetGroups(seats, [...declarations.slice(0, index), probe], [...chosen, { cardIds: [candidate.id] }], isLegal).error)
      return legal.length >= declaration.minTargets && search([...chosen, { cardIds: legal.slice(0, declaration.minTargets).map((candidate) => candidate.id) }])
    }
    for (const candidate of candidateIds(seats, turnState, stackObject, declaration)) {
      const given = isCounted ? { cardIds: [candidate.id] } : candidate.value
      const next = [...chosen, given]
      if (!chooseTargetGroups(seats, declarations.slice(0, next.length), next, isLegal).error && search(next)) return true
    }
    return false
  }
  return search([])
}

// --- Merged from target-exits.mjs ---
// A target is one object (400.7): a permanent that left the battlefield and came back after it was chosen is a new object and an
// illegal target (608.2b). The stack object keeps how often each battlefield target had left when it was chosen.

// How often the target's card has left the battlefield: a permanent, or a card in a graveyard (one that was put onto the battlefield
// and died in the meantime is another card there).
export function targetExitCount(seats, target) {
  if (typeof target?.cardId !== 'string' || target.zone === 'exile') return undefined
  const card = target.zone === 'graveyard' ? seats.flatMap((seat) => seat.graveyardCards ?? []).find((item) => item.id === target.cardId)
    : findBattlefieldCard(seats, target.cardId)?.card
  return card ? card.battlefieldExits ?? 0 : undefined
}

// Note the targets that have no count yet: called wherever targets are chosen for an object already on the stack (a triggered
// ability's, or an activated ability's declared targets).
export function noteTargetExits(seats, stackObject) {
  for (const target of Array.isArray(stackObject?.targets) ? stackObject.targets.slice(0, 32) : []) {
    if (Number.isSafeInteger(stackObject.targetExitCounts?.[target?.cardId])) continue
    const count = targetExitCount(seats, target)
    if (count !== undefined) stackObject.targetExitCounts = { ...stackObject.targetExitCounts, [target.cardId]: count }
  }
}

// --- Merged from target-legality.mjs ---
// 608.2b: an effect program with several filled targets does what it can for the legal ones. An illegal one is replaced by an id that
// matches nothing. (`requireAllTargets` programs, "two creatures fight", are judged in rules-resolution.mjs; target groups in
// engine/target-groups.mjs.)

const CARD_SLOTS = ['targetCardId', 'secondTargetCardId', 'thirdTargetCardId']
const SEAT_SLOTS = ['targetSeatId', 'secondTargetSeatId', 'thirdTargetSeatId']

// The filled slots of a program that are targets of its stack object, as [field, identity]. A slot filled another way (the event's
// player) is none of them.
function targetSlots(instruction, chosenIdentities) {
  return [...CARD_SLOTS.filter((field) => typeof instruction[field] === 'string').map((field) => [field, `card:${instruction[field]}`]),
    ...SEAT_SLOTS.filter((field) => Number.isSafeInteger(instruction[field])).map((field) => [field, `seat:${instruction[field]}`])]
    .filter(([, identity]) => chosenIdentities.has(identity))
}

const dropsIllegalTargets = (instruction, slots) => instruction?.type === 'effectProgram' && instruction.requireAllTargets !== true
  && (instruction.dropIllegalTargets === true || slots.length > 1)

// Whether the program still happens: null when it has at most one target slot (the caller checks that one).
export function keepsWithLegalTargets(instruction, chosenIdentities, legalIdentities) {
  const slots = targetSlots(instruction, chosenIdentities)
  return slots.length > 1 && dropsIllegalTargets(instruction, slots) ? slots.some(([, identity]) => legalIdentities.has(identity)) : null
}

export function clearIllegalTargetSlots(instruction, chosenIdentities, legalIdentities) {
  const slots = targetSlots(instruction, chosenIdentities)
  if (!dropsIllegalTargets(instruction, slots)) return
  for (const [field, identity] of slots) {
    if (!legalIdentities.has(identity)) instruction[field] = SEAT_SLOTS.includes(field) ? -1 : 'illegal-target'
  }
}

// --- Client-offered target groups & declared targets (601.2c, 602.2b) ---
const TARGET_FIELDS = { targetCard: 'targetCardId', targetSeat: 'targetSeatId', secondTargetCard: 'secondTargetCardId', secondTargetSeat: 'secondTargetSeatId',
  thirdTargetCard: 'thirdTargetCardId', thirdTargetSeat: 'thirdTargetSeatId', targetStackObjectId: 'stackObjectId' }
const COUNT_KEYS = ['minTargets', 'maxTargets', 'kickedTargets', 'kickedMinTargets', 'divideAmount', 'divideAmongUpTo', 'xTargets', 'maxTargetsCount', 'exactTargetsCount',
  'onePerController', 'differentControllers', 'sameController', 'maxTotalManaValue', 'maxTotalPower', 'differentNames', 'differentManaValues']
const withoutCount = (declaration) => Object.fromEntries(Object.entries(declaration).filter(([key]) => !COUNT_KEYS.includes(key)))
const listKey = (declaration) => declaration.stackObjectId !== undefined ? 'stackObjectIds' : declaration.seatId !== undefined ? 'seatIds' : 'cardIds'

export const namesNoTarget = (targets) => ['stackObjectId', ...Object.values(TARGET_FIELDS), 'targetCardIds', 'targetSeatIds']
  .every((field) => targets?.[field] === undefined)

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

export const offersSpellOrPermanent = (targetLists) => targetLists.some((targets) => targets.length === 1 && spellOrPermanentTarget(targets[0]))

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

export function offerDeclaredTargets(seats, turnState, declared, chosen, isLegal,
  { xValue = 0, costPaid = false, countLimit = () => Number.POSITIVE_INFINITY, divideAmount, object = 'spell' } = {}) {
  if (!Array.isArray(chosen) || chosen.length > declared.length) return { error: 'Choose the targets in order.' }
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
