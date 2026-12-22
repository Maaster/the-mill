import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCreatureTypes,
  hasCreatureSubtype,
  hasEveryCreatureType,
  hasKeyword,
  hasLostAllAbilities,
  isCreature,
  isProtectedFromCard,
} from '../rules-characteristics.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { ringBearerSeatId } from '../rules-state/ring-tempts.mjs'
import {
  blockerConditionAllowsBlock,
  defenderPreventsBlocking,
  moreThanOpponent,
} from './restrictions-and-costs.mjs'
import { blockDeclarationRestrictionError } from '../engine/combat-restrictions.mjs'
import { getImmortalObligationSeatId, isBlockedByStandOrFall } from '../engine/domains/zone-statics-and-locks.mjs'
import { canBlockUnderRagingRiver } from '../engine/domains/combat-and-damage-shields.mjs'
import { cantBeBlockedUnlessAttackingOwnerError } from '../engine/domains/zone-and-target-rules.mjs'
import { defenderControlsThreeSharingCreatureType } from '../engine/domains/choices-and-players.mjs'
import { getSectorBlockingError, isBlockedByCantBlockParity } from '../engine/domains/tokens-and-counters.mjs'
import { isBlockedByArcticFoxesRule } from '../engine/domains/combat-statics.mjs'

// O22: "can block creatures with shadow as though it had shadow", "can block Dragons as though it had reach".
export function blocksAsThough(blockerCharacteristics, attackerCharacteristics, keyword) {
  const subtypes = String(attackerCharacteristics?.typeLine ?? '').split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/) ?? []
  return (blockerCharacteristics?.blocksAsThough ?? []).some((entry) => entry.keyword === keyword
    && (entry.attackerSubtype === undefined || subtypes.includes(entry.attackerSubtype)))
}

export const LANDWALK_QUALITIES = new Map([
  ['landwalk', { any: true }],
  ['nonbasic landwalk', { nonbasic: true }],
  ['islandwalk', { subtype: 'island' }],
  ['swampwalk', { subtype: 'swamp' }],
  ['forestwalk', { subtype: 'forest' }],
  ['plainswalk', { subtype: 'plains' }],
  ['mountainwalk', { subtype: 'mountain' }],
  ['desertwalk', { subtype: 'desert' }],
  ['snow landwalk', { supertype: 'snow' }],
  ['legendary landwalk', { supertype: 'legendary' }],
  ['artifact landwalk', { artifact: true }],
  ['snow forestwalk', { subtype: 'forest', supertype: 'snow' }],
  ['snow plainswalk', { subtype: 'plains', supertype: 'snow' }],
  ['snow swampwalk', { subtype: 'swamp', supertype: 'snow' }],
])

const LAND_TYPE_NAMES = new Set(['plains', 'island', 'swamp', 'mountain', 'forest', 'cave', 'cloud', 'desert', 'gate', 'lair', 'locus',
  'mine', 'planet', 'power-plant', 'sphere', 'tower', 'town', "urza's"])
export function landwalkQualities(derived) {
  const extra = []
  for (const keyword of derived?.keywords ?? []) {
    const name = String(keyword).toLocaleLowerCase('en')
    if (LANDWALK_QUALITIES.has(name)) continue
    const match = /^(snow )?(.+)walk$/.exec(name)
    if (match && LAND_TYPE_NAMES.has(match[2])) extra.push([name, { subtype: match[2], ...(match[1] ? { supertype: 'snow' } : {}) }])
  }
  return [...LANDWALK_QUALITIES, ...extra]
}

function characteristics(card, seats, turnState) {
  return deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
}

function hasLandQuality(card, quality, seats, turnState) {
  const derived = characteristics(card, seats, turnState)
  if (!/\bLand\b/i.test(derived.typeLine)) return false
  const [supertypes, subtypeLine = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
  const supertypeSet = new Set(supertypes.split(/\s+/).map((value) => value.toLocaleLowerCase('en')))
  const subtypeSet = new Set(subtypeLine.split(/\s+/).map((value) => value.toLocaleLowerCase('en')))
  if (quality.any) return true
  const hasQualifier = quality.artifact || quality.nonbasic || quality.subtype || quality.supertype
  if (!hasQualifier) return false
  if (quality.artifact && !supertypeSet.has('artifact')) return false
  if (quality.nonbasic && supertypeSet.has('basic')) return false
  if (quality.subtype && !subtypeSet.has(quality.subtype)) return false
  if (quality.supertype && !supertypeSet.has(quality.supertype)) return false
  return true
}

// Unified creature-vs-creature blocking legality error, shared by `canBlockAttacker`
// and `validateDeclareBlockerReadOnly` (returns an error string, or null when legal).
export function getBlockerLegalityError(seats, turnState, blockerEntry, attackerEntry, defendingSeat, { legalityOnly = false } = {}) {
  const blocker = blockerEntry?.card ?? blockerEntry
  const attacker = attackerEntry?.card ?? attackerEntry
  if (!blocker || !attacker) return 'Choose a creature on your battlefield to block.'
  const blockerSeat = blockerEntry?.seat ?? defendingSeat
  const attackerSeat = attackerEntry?.seat
    ?? (seats ?? []).find((s) => (s.battlefieldCards ?? []).some((c) => c.id === attacker.id))
    ?? null
  const blockerCharacteristics = characteristics(blocker, seats, turnState)
  const attackerCharacteristics = characteristics(attacker, seats, turnState)
  const blockerPower = blockerCharacteristics.power
  const attackerPower = attackerCharacteristics.power
  const defendingSeatId = defendingSeat?.id ?? blockerSeat?.id

  if (!isCreature(blocker, blockerCharacteristics) && !(!blocker.type_line && blocker.tags?.includes('Creature') === true)) {
    return 'Choose a creature on your battlefield to block.'
  }
  if (typeof blocker.prohibitAttackAndBlockWhileSourceCardId === 'string') {
    return 'This creature cannot attack or block while its captor remains on the battlefield.'
  }
  if (blocker.cantBlockTurnNumber === turnState?.turnNumber || blocker.cantAttackBlockUntilNextTurn) {
    return 'This creature cannot block this turn.'
  }
  if ((blocker.cantAttackBlockWhileSourceTappedCardIds ?? []).some((sourceCardId) =>
    findBattlefieldCard(seats ?? [], sourceCardId)?.card.rotation === 90)) {
    return 'This creature cannot block while the restricting source remains tapped.'
  }
  if ((blocker.rotation ?? 0) !== 0 && !hasKeyword(blockerCharacteristics, 'Can block while tapped')) {
    return 'A tapped creature cannot block.'
  }
  if (hasKeyword(blockerCharacteristics, "Can't block")
    || blockerCharacteristics.cantBlockByExternalEffect === true) {
    return 'This creature cannot block this turn.'
  }
  if (hasKeyword(blockerCharacteristics, 'Decayed')) {
    return 'A creature with Decayed cannot block.'
  }
  if (hasKeyword(blockerCharacteristics, 'Unleash')
    && Number.isSafeInteger(blocker.plusOneCounters)
    && blocker.plusOneCounters > 0) {
    return 'A creature with Unleash and a +1/+1 counter cannot block.'
  }
  if (blockerPower === null) {
    return 'This combat prototype requires creatures to have numeric power.'
  }
  if (attacker.cantBeBlockedBySeatIdsUntilTurn?.turnNumber === turnState?.turnNumber
    && attacker.cantBeBlockedBySeatIdsUntilTurn.seatIds.includes(defendingSeatId)) {
    return 'That attacker cannot be blocked by creatures you control this turn.'
  }
  if (attackerSeat || Number.isSafeInteger(attacker.ownerSeatId)) {
    const ownerBlockErr = cantBeBlockedUnlessAttackingOwnerError(
      { card: attacker, seat: attackerSeat },
      defendingSeat,
      attackerCharacteristics,
    )
    if (ownerBlockErr) return ownerBlockErr
  }
  const sectorErr = getSectorBlockingError(attacker, blocker, turnState)
  if (sectorErr) return sectorErr
  if (isBlockedByCantBlockParity(blocker, turnState)) {
    return 'Creatures with that mana value parity cannot block this turn.'
  }
  if (isBlockedByStandOrFall(turnState, defendingSeatId, blocker.id)) {
    return 'Stand or Fall prevents that creature from blocking this turn.'
  }
  const blockerObligorSeatId = getImmortalObligationSeatId(blocker)
  if (Number.isSafeInteger(blockerObligorSeatId) && attackerSeat?.id === blockerObligorSeatId) {
    return 'Immortal Obligation prevents that creature from blocking creatures you control.'
  }
  if (Number.isSafeInteger(attackerCharacteristics.cantBeBlockedIfPowerAtMost)
    && Number.isSafeInteger(attackerPower)
    && attackerPower <= attackerCharacteristics.cantBeBlockedIfPowerAtMost) {
    return `${attacker.name} can't be blocked while its power is ${attackerCharacteristics.cantBeBlockedIfPowerAtMost} or less.`
  }
  if (isBlockedByArcticFoxesRule(seats, turnState, attackerCharacteristics, blocker, blockerSeat, defendingSeat, matchesObject)) {
    return `${blocker.name} cannot block ${attacker.name}.`
  }
  if (cardHasRule(attacker, 'graxiplonEvasion', seats, turnState) === true
    && !hasLostAllAbilities(attacker, seats, turnState)
    && !defenderControlsThreeSharingCreatureType(seats, turnState, defendingSeatId, deriveCardCharacteristics, getCreatureTypes, hasEveryCreatureType)) {
    return `${attacker.name} can't be blocked unless defending player controls three or more creatures that share a creature type.`
  }
  if (!canBlockUnderRagingRiver(turnState, blocker, blockerCharacteristics, attacker, defendingSeatId)) {
    return `${blocker.name} cannot block ${attacker.name} (Raging River).`
  }
  if (hasKeyword(attackerCharacteristics, "Can't be blocked")) {
    return 'That attacker cannot be blocked this turn.'
  }
  // CR 701.54c: Ring-bearer Level 1 — can't be blocked by creatures with greater power.
  if (ringBearerSeatId(seats, turnState, attacker.id) !== undefined
    && attackerPower !== null && blockerPower > attackerPower) {
    return 'A creature with greater power cannot block a Ring-bearer.'
  }
  if (attacker.hasteBlockingRestrictionTurnNumber === turnState?.turnNumber
    && !hasKeyword(blockerCharacteristics, 'Haste')) {
    return 'Only creatures with haste can block that attacker this turn.'
  }
  if (hasKeyword(attackerCharacteristics, 'Flying')
    && !hasKeyword(blockerCharacteristics, 'Flying')
    && !hasKeyword(blockerCharacteristics, 'Reach')
    && !blocksAsThough(blockerCharacteristics, attackerCharacteristics, 'Reach')) {
    return 'A creature without flying or reach cannot block a creature with flying.'
  }
  if (isProtectedFromCard(attackerCharacteristics, blocker, blockerCharacteristics, {
    seats,
    turnState,
    sourceSeatId: blockerSeat?.id,
    ...(attackerSeat?.id !== undefined ? { targetSeatId: attackerSeat.id } : {}),
  })) {
    return 'A creature with protection from the blocker cannot be blocked by it.'
  }
  if (attackerSeat
    && !moreThanOpponent(seats, turnState, blockerCharacteristics.blockRequiresMoreThanAttacker, attackerSeat.id)) {
    return 'This creature cannot block unless its controller controls more of the required permanents than the attacking player.'
  }
  if (Number.isSafeInteger(attackerCharacteristics.cantBeBlockedByPowerAtMost)
    && blockerPower <= attackerCharacteristics.cantBeBlockedByPowerAtMost) {
    return `That attacker cannot be blocked by creatures with power ${attackerCharacteristics.cantBeBlockedByPowerAtMost} or less.`
  }
  if (Number.isSafeInteger(attackerCharacteristics.cantBeBlockedByPowerAtLeast)
    && blockerPower >= attackerCharacteristics.cantBeBlockedByPowerAtLeast) {
    return `That attacker cannot be blocked by creatures with power ${attackerCharacteristics.cantBeBlockedByPowerAtLeast} or greater.`
  }
  if (Array.isArray(attacker.cantBeBlockedByOpponentsOfSeats)
    && attacker.cantBeBlockedByOpponentsOfSeats.some((entry) =>
      entry.turnNumber === turnState?.turnNumber
      && (entry.exits === undefined || entry.exits === (attacker.battlefieldExits ?? 0))
      && blockerSeat?.id !== entry.seatId)) {
    return "That attacker cannot be blocked by creatures that player's opponents control this turn."
  }
  if (typeof attackerCharacteristics.cantBeBlockedExceptBySubtype === 'string'
    && !hasCreatureSubtype(blocker, attackerCharacteristics.cantBeBlockedExceptBySubtype, blockerCharacteristics)) {
    return `That attacker can only be blocked by creatures with the ${attackerCharacteristics.cantBeBlockedExceptBySubtype} subtype.`
  }
  if (Array.isArray(attackerCharacteristics.cantBeBlockedBySubtypes)
    && attackerCharacteristics.cantBeBlockedBySubtypes.some((subtype) =>
      hasCreatureSubtype(blocker, subtype, blockerCharacteristics))) {
    return 'That attacker cannot be blocked by a creature with the restricted subtype.'
  }
  if (attackerCharacteristics.cantBeBlockedByFlying === true
    && hasKeyword(blockerCharacteristics, 'Flying')) {
    return 'That attacker cannot be blocked by creatures with flying.'
  }
  const blockingRestriction = attacker.blockingRestrictionUntilTurn
  if (blockingRestriction?.turnNumber === turnState?.turnNumber && typeof blockingRestriction.subtype === 'string') {
    const hasSubtype = hasCreatureSubtype(blocker, blockingRestriction.subtype, blockerCharacteristics)
      || ((blockerCharacteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '').split(/\s+/)
        .some((subtype) => subtype.toLocaleLowerCase('en') === blockingRestriction.subtype.toLocaleLowerCase('en')))
    if (blockingRestriction.restriction === 'onlySubtype' && !hasSubtype) {
      return `That attacker can only be blocked by ${blockingRestriction.subtype} creatures this turn.`
    }
    if (blockingRestriction.restriction === 'notSubtype' && hasSubtype) {
      return `That attacker cannot be blocked by ${blockingRestriction.subtype} creatures this turn.`
    }
  }
  if ((blockerCharacteristics.cantBlockAttackerFilters ?? []).some((filter) => matchesObject({
    seats,
    turnState,
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId: blockerSeat?.id, sourceCardId: blocker.id },
  }, attacker, attackerSeat, filter))) {
    return 'That creature cannot block that attacker.'
  }
  if (attackerSeat && (blockerCharacteristics.cantBlockControllersOf ?? []).includes(attackerSeat.id)) {
    return 'That creature cannot block that attacker.'
  }
  if ((attackerCharacteristics.cantBeBlockedByFilters ?? []).some((filter) => matchesObject({
    seats,
    turnState,
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId: attackerSeat?.id, sourceCardId: attacker.id },
  }, blocker, blockerSeat, filter))) {
    return 'That attacker cannot be blocked by that creature.'
  }
  const artifactCreature = /\bArtifact\b/i.test(blockerCharacteristics.typeLine)
  if (hasKeyword(attackerCharacteristics, 'Fear')
    && !artifactCreature
    && !blockerCharacteristics.colors.some((color) => color.toLocaleLowerCase('en') === 'b')) {
    return 'A creature with fear can only be blocked by artifact creatures or black creatures.'
  }
  if (hasKeyword(attackerCharacteristics, 'Intimidate')
    && !artifactCreature
    && !attackerCharacteristics.colors.some((color) =>
      blockerCharacteristics.colors.some((blockerColor) =>
        blockerColor.toLocaleLowerCase('en') === color.toLocaleLowerCase('en')))) {
    return 'A creature with intimidate can only be blocked by artifact creatures or creatures that share a color with it.'
  }
  if ((attackerCharacteristics.unblockableWhileDefenderControls ?? []).some((filter) =>
    (defendingSeat?.battlefieldCards ?? []).some((card) => matchesObject({
      seats,
      turnState,
      bindings: {},
      subject: null,
      stackObject: { controllerSeatId: attackerSeat?.id, sourceCardId: attacker.id },
    }, card, defendingSeat, filter)))) {
    return 'That attacker cannot be blocked while the defending player controls that permanent.'
  }
  if (defenderPreventsBlocking(seats, turnState, attackerCharacteristics, defendingSeat)) {
    return 'That attacker cannot be blocked while that defending-player condition is met.'
  }
  if (!blockerConditionAllowsBlock(seats, turnState, blockerCharacteristics, blockerSeat?.id)) {
    return 'This creature cannot block because its blocking condition is not met.'
  }
  const staffOfTheAgesActive = (seats ?? []).some((seat) =>
    (seat.battlefieldCards ?? []).some((permanent) =>
      cardHasRule(permanent, 'landwalkAbilitiesDoNotRestrictBlocking', seats, turnState)
      && !hasLostAllAbilities(permanent, seats, turnState)))
  const landwalks = landwalkQualities(attackerCharacteristics)
  const hasSpecificLandwalk = landwalks.some(([keyword]) =>
    keyword !== 'landwalk' && hasKeyword(attackerCharacteristics, keyword))
  const ignoredLandwalk = new Set(attackerCharacteristics.landwalkIgnoredForBlocking ?? [])
  const landwalk = !staffOfTheAgesActive && blockerCharacteristics.blocksIgnoringLandwalk !== true && landwalks.find(([keyword, quality]) =>
    hasKeyword(attackerCharacteristics, keyword)
      && !ignoredLandwalk.has(keyword)
      && (keyword !== 'landwalk' || !hasSpecificLandwalk)
      && defendingSeat?.battlefieldCards?.some((card) => hasLandQuality(card, quality, seats, turnState)))
  if (landwalk) {
    const [keyword] = landwalk
    return `A creature with ${keyword} cannot be blocked while the defending player controls a matching land.`
  }
  if (hasKeyword(attackerCharacteristics, 'Shadow')
    !== hasKeyword(blockerCharacteristics, 'Shadow')
    && !(hasKeyword(attackerCharacteristics, 'Shadow') && blocksAsThough(blockerCharacteristics, attackerCharacteristics, 'Shadow'))) {
    return 'A creature with shadow can only be blocked by another creature with shadow.'
  }
  if (hasKeyword(attackerCharacteristics, 'Horsemanship')
    !== hasKeyword(blockerCharacteristics, 'Horsemanship')) {
    return 'A creature with horsemanship can only be blocked by another creature with horsemanship.'
  }
  if (hasKeyword(attackerCharacteristics, 'Skulk')
    && attackerPower !== null && blockerPower > attackerPower) {
    return 'A creature with greater power cannot block a creature with skulk.'
  }
  if (legalityOnly) {
    const restrictionErr = blockDeclarationRestrictionError(
      seats,
      turnState,
      defendingSeatId,
      { card: blocker, seat: blockerSeat },
      { card: attacker, ...(attackerSeat ? { seat: attackerSeat } : {}) },
      blockerCharacteristics,
      attackerCharacteristics,
      [],
      { legalityOnly: true },
    )
    if (restrictionErr) return restrictionErr
  }
  return null
}

export function canBlockAttacker(seats, turnState, blocker, attacker, defendingSeat) {
  return getBlockerLegalityError(
    seats,
    turnState,
    { card: blocker, seat: defendingSeat },
    { card: attacker },
    defendingSeat,
    { legalityOnly: true },
  ) === null
}
