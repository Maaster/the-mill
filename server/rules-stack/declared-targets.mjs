// The table client picks a spell's target by a single target kind
// (src/features/table-controller.ts). Spells whose effect programs declare
// their target (imported and authored definitions) have no legacy
// `targetKind`, so the spell summary derives one here. The server still
// checks the chosen target against the declaration (rules-casting castSpell).

const SERVER_OFFERED_TARGET_ZONES = new Set(['graveyard', 'exile', 'battlefieldOrExile', 'graveyardOrExile', 'battlefieldOrGraveyard', 'stackOrBattlefieldOrGraveyard'])
const NON_STANDARD_TARGET_ZONES = new Set(['exile', 'battlefieldOrExile', 'graveyardOrExile', 'battlefieldOrGraveyard', 'stackOrBattlefieldOrGraveyard'])

// The client kind for one declared target, or null when the client has no
// picker for it (graveyard, exile, or multi-zone union targets).
export function declaredTargetClientKind(target) {
  if (!target || typeof target !== 'object') return null
  if (target.stackObjectId) return 'spell'
  if (SERVER_OFFERED_TARGET_ZONES.has(target.zone)) return null
  if (target.cardId && target.seatId) return 'creatureOrPlayer'
  if (target.seatId) return 'player'
  if (target.requireCreature && !target.requirePermanent) return 'creature'
  if (target.requireNonlandPermanent) return 'nonlandPermanent'
  return 'permanent'
}

// TT1, ST1-ST3: a spell's two paired targets, [first, second], or null. The
// first is `targetCard` (which may also allow a player, `targetSeat`) or a
// player only (`targetSeat`); the second likewise with `secondTargetCard` /
// `secondTargetSeat`. Neither is a spell or a counted target; GT1: either may
// be a card in a graveyard (`graveyardPairedTarget`).
// TQ1: the second may be optional ("up to one target creature": minTargets 0,
// maxTargets 1; see `optionalPairedTarget`); GT1: the first too, when the
// second is.
export function optionalPairedTarget(target) {
  return target?.minTargets === 0 && target.maxTargets === 1 && target.divideAmount === undefined
    && target.xTargets === undefined && target.onePerController === undefined && target.sameController === undefined
    && target.maxTotalManaValue === undefined && target.maxTotalPower === undefined && target.kickedTargets === undefined
}
// SV2: or a slot whose count depends on the kicker (GT5's `kickedTargets`,
// paid before targets are chosen, 601.2b-c): { minTargets: 0, maxTargets: 0,
// kickedTargets: 1 } is chosen only when the spell is kicked ("If this spell
// was kicked, it also deals 4 damage to target player"), { minTargets: 1,
// maxTargets: 1, kickedTargets: 0 } only when it isn't ("Exile target artifact
// or enchantment. If this spell was kicked, exile target nonland permanent
// instead").
export function kickedPairedTarget(target) {
  return target?.minTargets === target?.maxTargets && (target.minTargets === 0 || target.minTargets === 1)
    && (target.kickedTargets === 0 || target.kickedTargets === 1) && target.kickedMinTargets === undefined && target.minTargets !== target.kickedTargets
    && target.divideAmount === undefined && target.xTargets === undefined && target.onePerController === undefined
    && target.sameController === undefined && target.maxTotalManaValue === undefined
}
// Whether a paired slot is chosen for a spell cast with or without the kicker.
export function pairedSlotRequired(target, kickerPaid) {
  return kickedPairedTarget(target) ? (kickerPaid ? target.kickedTargets : target.minTargets) === 1
    : !optionalPairedTarget(target)
}
// GT1: or a card in a graveyard ("Destroy target creature. Return up to one
// target creature card from your graveyard to your hand"): a card slot only,
// never a player.
export function graveyardPairedTarget(target) {
  return target?.zone === 'graveyard' && target.cardId !== undefined && target.seatId === undefined
}
// SV1: or three ("1 damage to any target, 2 damage to another target, and 3
// damage to a third target"): the third with `thirdTargetCard` /
// `thirdTargetSeat`. An optional slot is followed only by optional ones
// (601.2c: "target creature, up to one other target creature and up to one
// other target creature").
export const PAIRED_TARGET_SLOTS = Object.freeze([['targetCard', 'targetSeat'], ['secondTargetCard', 'secondTargetSeat'],
  ['thirdTargetCard', 'thirdTargetSeat']])
// SV6: or a spell on the stack as the first target ("Counter target spell.
// Return target permanent to its owner's hand."): `targetStackObjectId`, chosen
// as `targets.stackObjectId`, beside card targets. It is never optional.
export function stackPairedTarget(target) {
  return target?.stackObjectId === 'targetStackObjectId' && target.zone === 'stack' && target.cardId === undefined
    && target.seatId === undefined && target.minTargets === undefined && target.maxTargets === undefined
}
export function stackOrPermanentPairedTarget(target) {
  return target?.stackObjectId === 'targetStackObjectId' && target.cardId === 'targetCard' && target.orSpell !== undefined
    && target.seatId === undefined && target.minTargets === undefined && target.maxTargets === undefined
}
export function pairedTargetDeclarations(declared) {
  if (!Array.isArray(declared) || (declared.length !== 2 && declared.length !== 3)) return null
  const slots = PAIRED_TARGET_SLOTS.slice(0, declared.length)
  const fits = (target, [card, seat]) => target && typeof target === 'object'
    && (card === 'targetCard' && (stackPairedTarget(target) || stackOrPermanentPairedTarget(target)) || (target.cardId === card ? target.seatId === undefined || target.seatId === seat
      : target.cardId === undefined && target.seatId === seat)
    && target.stackObjectId === undefined && (target.zone === undefined || graveyardPairedTarget(target)))
    && (target.maxTargets === undefined && target.minTargets === undefined || optionalPairedTarget(target)
      || kickedPairedTarget(target))
  const pair = slots.map((slot) => declared.find((target) => fits(target, slot)))
  // U2: two player targets ("target player ... another target player") pair as well: the second with `requireDifferentTarget`.
  if (!pair.every(Boolean) || new Set(pair).size !== pair.length) return null
  // GT1: the first may be optional only when the second is too; SV1: an
  // optional slot is followed only by optional ones.
  return pair.every((target, index) => !optionalPairedTarget(target) || pair.slice(index + 1).every(optionalPairedTarget))
    ? pair : null
}

// One client kind covering several kinds (the targeted modes of a modal
// spell): undefined for none, null when no single picker covers them all.
export function combinedClientTargetKind(kinds) {
  const distinct = [...new Set(kinds)]
  if (distinct.length === 0) return undefined
  if (distinct.includes(null)) return null
  if (distinct.length === 1) return distinct[0]
  if (distinct.every((kind) => ['creature', 'player', 'creatureOrPlayer'].includes(kind))) return 'creatureOrPlayer'
  if (distinct.every((kind) => ['creature', 'permanent', 'nonlandPermanent'].includes(kind))) return 'permanent'
  return null
}

// Whether the server offers the spell's targets as it is cast (engine/target-group-choice.mjs, `offerDeclaredTargets`), because the client
// has no single picker for them: a card in a graveyard, or a "choose one" spell whose modes target different kinds, whose mode has several
// targets, or whose modes each have a target while Entwine may choose them all. (A spell with a mode count: `modeTargetsOffered`.)
export function spellTargetsOffered(spell) {
  if (spell?.target?.kind !== undefined || spell?.modeCount) return false
  const declared = declaredTargetsOf(spell?.effect)
  const modes = (Array.isArray(spell?.modes) ? spell.modes : []).map((mode) => declaredTargetsOf(mode.instructions)).filter((targets) => targets.length > 0)
  if (declared.length > 0) {
    return modes.length === 0 && (
      (declared.length === 1 && !Number.isSafeInteger(declared[0].maxTargets) && declaredTargetClientKind(declared[0]) === null)
      || (declared.length > 1 && declared.some((target) => target.divideAmount !== undefined))
    )
  }
  return modes.length > 0 && (modes.some((targets) => targets.length > 1 || Number.isSafeInteger(targets[0].maxTargets))
    || modes.length > 1 && spell.castOptions?.entwine !== undefined
    || combinedClientTargetKind(modes.map(([target]) => declaredTargetClientKind(target))) === null)
}
// A mode of a spell with a mode count: the client asks for one target (or one list of cards) a mode, so a mode of two targets,
// an X-counted target, a counted player target, or an exile/union-zone target is offered by the server.
export function modeTargetsOffered(mode) {
  const declared = declaredTargetsOf(mode?.instructions)
  return declared.length > 1 || declared.some((target) => target.xTargets !== undefined
    || NON_STANDARD_TARGET_ZONES.has(target.zone)
    || (Number.isSafeInteger(target.maxTargets) && target.seatId !== undefined))
}

// The stack kinds the declared stack targets allow beyond spells
// (`requireStackKinds`: "target spell or ability"), for the client's stack
// picker; undefined when they allow only spells.
export function declaredStackKinds(targets) {
  const kinds = new Set()
  for (const target of targets ?? []) {
    if (!target?.stackObjectId) continue
    for (const kind of Array.isArray(target.requireStackKinds) ? target.requireStackKinds : ['spell']) kinds.add(kind)
  }
  return kinds.size > 0 && !(kinds.size === 1 && kinds.has('spell')) ? [...kinds] : undefined
}

// The declared targets of a list of instructions.
export function declaredTargetsOf(instructions) {
  return (Array.isArray(instructions) ? instructions : [])
    .filter((instruction) => instruction?.type === 'effectProgram')
    .flatMap((instruction) => instruction.targets ?? [])
}

// "For each opponent, up to one target ... that player controls"
// (`onePerController` on a counted target): no two of the chosen permanents
// have the same controller.
export function targetsHaveDistinctControllers(seats, cardIds) {
  // V4: a card in a graveyard counts for the player whose graveyard it is in ("for each opponent, up to one target creature card from that player's graveyard").
  const controllers = cardIds.map((cardId) => seats.find((seat) => (seat.battlefieldCards ?? [])
    .some((card) => card.id === cardId) || (seat.graveyardCards ?? []).some((card) => card.id === cardId))?.id)
  return controllers.every((seatId) => seatId !== undefined) && new Set(controllers).size === controllers.length
}

// PRE45 (608.2b): the chosen targets of such a declaration, each with what its legality rests on as the ability resolves. "Target
// creature that player controls" is illegal once another player controls it: `requireControllerSeatId` is the player it was chosen
// for. "Controlled by different players" (`differentControllers`) is illegal while one player controls two of the targets.
export function withChosenControllers(seats, declaration, targets) {
  if (!declaration?.onePerController) return targets
  if (declaration.differentControllers === true) {
    return targets.map((target) => ({ ...target, requireDifferentControllerFrom: targets
      .filter((other) => other !== target && typeof other.cardId === 'string').map((other) => other.cardId) }))
  }
  return targets.map((target) => {
    const seatId = seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === target.cardId))?.id
    return seatId === undefined ? target : { ...target, requireControllerSeatId: seatId }
  })
}

// "Up to three target cards from a single graveyard" (`sameController` on a
// counted target, ZP2): every chosen card is in the same player's graveyard
// (a permanent: controlled by the same player).
export function targetsShareController(seats, cardIds) {
  const holders = cardIds.map((cardId) => seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === cardId)
    || (seat.graveyardCards ?? []).some((card) => card.id === cardId))?.id)
  return holders.every((seatId) => seatId !== undefined) && new Set(holders).size <= 1
}

// GT3: "... target cards with total mana value 3 or less" (`maxTotalManaValue`
// on a counted target): the chosen cards' mana values (in a graveyard or on
// the battlefield) add up to no more than the limit.
export function targetsTotalManaValue(seats, cardIds) {
  return cardIds.reduce((total, cardId) => {
    const card = seats.flatMap((seat) => [...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? [])])
      .find((item) => item.id === cardId)
    return total + (Number.isFinite(card?.cmc) ? card.cmc : 0)
  }, 0)
}
