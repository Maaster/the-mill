import {
  deriveCardCharacteristics,
  hasKeyword,
  isCreature,
  isProtectedFromCard,
} from '../rules-characteristics.mjs'
import { cardHasRule, getCardRuleDefinition } from '../card-rules.mjs'

// O22: "can block creatures with shadow as though it had shadow", "can block Dragons as though it had reach".
// The blocker's derived `blocksAsThough` lists `{ keyword, attackerSubtype? }`; it counts for an attacker with that subtype, or any attacker without one.
export function blocksAsThough(blockerCharacteristics, attackerCharacteristics, keyword) {
  const subtypes = String(attackerCharacteristics?.typeLine ?? '').split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/) ?? []
  return (blockerCharacteristics?.blocksAsThough ?? []).some((entry) => entry.keyword === keyword
    && (entry.attackerSubtype === undefined || subtypes.includes(entry.attackerSubtype)))
}
import { ringBearerSeatId } from '../rules-state/ring-tempts.mjs'
import { blockerConditionAllowsBlock, defenderPreventsBlocking } from './defender-conditions.mjs'
import { blockDeclarationRestrictionError } from '../engine/combat-restrictions.mjs'
import { getImmortalObligationSeatId, isBlockedByStandOrFall } from '../engine/domains/zone-statics-and-locks.mjs'
import { canBlockUnderRagingRiver } from '../engine/domains/combat-and-damage-shields.mjs'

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

// A12: landwalk of any land type ("landwalk of the chosen type": "Gatewalk", "Snow lairwalk"), beside the fixed kinds above (702.14).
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
  return deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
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

export function canBlockAttacker(seats, turnState, blocker, attacker, defendingSeat) {
  const blockerCharacteristics = characteristics(blocker, seats, turnState)
  const attackerCharacteristics = characteristics(attacker, seats, turnState)
  const power = blockerCharacteristics.power
  const blockingRestriction = attacker.blockingRestrictionUntilTurn
  const ringBearerActive = ringBearerSeatId(seats, turnState, attacker.id) !== undefined
  if (!isCreature(blocker, blockerCharacteristics)
    || (blocker.rotation ?? 0) !== 0 && !hasKeyword(blockerCharacteristics, 'Can block while tapped')
    || typeof blocker.prohibitAttackAndBlockWhileSourceCardId === 'string'
    || hasKeyword(blockerCharacteristics, "Can't block")
    || blockerCharacteristics.cantBlockByExternalEffect === true
    || hasKeyword(blockerCharacteristics, 'Decayed')
    || (hasKeyword(blockerCharacteristics, 'Unleash')
      && Number.isSafeInteger(blocker.plusOneCounters)
      && blocker.plusOneCounters > 0)
    || power === null) return false
  if (blockingRestriction?.turnNumber === turnState.turnNumber) {
    const subtypeLine = blockerCharacteristics.typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''
    const hasSubtype = subtypeLine.split(/\s+/).some((subtype) =>
      subtype.toLocaleLowerCase('en')
        === blockingRestriction.subtype.toLocaleLowerCase('en'))
    if (blockingRestriction.restriction === 'onlySubtype' && !hasSubtype
      || blockingRestriction.restriction === 'notSubtype' && hasSubtype) return false
  }
  if (ringBearerActive && attackerCharacteristics.power !== null
    && power > attackerCharacteristics.power) return false
  if (attacker.cantBeBlockedBySeatIdsUntilTurn?.turnNumber === turnState.turnNumber
    && attacker.cantBeBlockedBySeatIdsUntilTurn.seatIds.includes(defendingSeat?.id)) return false
  if (!canBlockUnderRagingRiver(turnState, blocker, blockerCharacteristics, attacker, defendingSeat?.id)) return false
  if (hasKeyword(attackerCharacteristics, "Can't be blocked")) return false
  // P6.5E (Stand or Fall): only creatures in the chosen pile can block this turn.
  if (isBlockedByStandOrFall(turnState, defendingSeat?.id, blocker.id)) return false
  // P6.5E (Immortal Obligation): while it has a duty counter, it can't block creatures obligor controls.
  const obligorSeatId = getImmortalObligationSeatId(blocker)
  if (Number.isSafeInteger(obligorSeatId)) {
    const attackerSeat = (seats ?? []).find((s) => (s.battlefieldCards ?? []).some((c) => c.id === attacker.id))
    if (attackerSeat?.id === obligorSeatId) return false
  }
  if (blockDeclarationRestrictionError(seats, turnState, defendingSeat?.id, { card: blocker, seat: defendingSeat },
    { card: attacker }, blockerCharacteristics, attackerCharacteristics, [], { legalityOnly: true })) return false
  if (defenderPreventsBlocking(seats, turnState, attackerCharacteristics, defendingSeat)) return false
  if (!blockerConditionAllowsBlock(seats, turnState, blockerCharacteristics, defendingSeat?.id)) return false
  if (attacker.hasteBlockingRestrictionTurnNumber === turnState.turnNumber
    && !hasKeyword(blockerCharacteristics, 'Haste')) return false
  if (hasKeyword(attackerCharacteristics, 'Flying')
    && !hasKeyword(blockerCharacteristics, 'Flying')
    && !hasKeyword(blockerCharacteristics, 'Reach')
    && !blocksAsThough(blockerCharacteristics, attackerCharacteristics, 'Reach')) return false
  if (isProtectedFromCard(attackerCharacteristics, blocker, blockerCharacteristics, {
    seats, turnState, sourceSeatId: defendingSeat?.id,
  })) return false
  const artifactCreature = /\bArtifact\b/i.test(blockerCharacteristics.typeLine)
  if (hasKeyword(attackerCharacteristics, 'Fear')
    && !artifactCreature
    && !blockerCharacteristics.colors.some((color) => color.toLocaleLowerCase('en') === 'b')) return false
  if (hasKeyword(attackerCharacteristics, 'Intimidate')
    && !artifactCreature
    && !attackerCharacteristics.colors.some((color) =>
      blockerCharacteristics.colors.some((blockerColor) =>
        blockerColor.toLocaleLowerCase('en') === color.toLocaleLowerCase('en')))) return false
  const landwalks = landwalkQualities(attackerCharacteristics)
  const hasSpecificLandwalk = landwalks.some(([keyword]) =>
    keyword !== 'landwalk' && hasKeyword(attackerCharacteristics, keyword))
  const landwalkDoesNotRestrictBlocking = seats.some((seat) =>
    (seat.battlefieldCards ?? []).some((permanent) =>
      permanent.isMorphedFaceDown !== true
      && permanent.isDisguisedFaceDown !== true
      && permanent.isCloakedFaceDown !== true
      && permanent.isManifestedFaceDown !== true
      && cardHasRule(permanent, 'landwalkAbilitiesDoNotRestrictBlocking') === true))
  // SX4: landwalk a static ignores for blocking, or a blocker that ignores it.
  const ignoredLandwalk = new Set(attackerCharacteristics.landwalkIgnoredForBlocking ?? [])
  if (!landwalkDoesNotRestrictBlocking && blockerCharacteristics.blocksIgnoringLandwalk !== true
    && landwalks.some(([keyword, quality]) =>
    hasKeyword(attackerCharacteristics, keyword)
      && !ignoredLandwalk.has(keyword)
      && (keyword !== 'landwalk' || !hasSpecificLandwalk)
      && defendingSeat?.battlefieldCards.some((card) =>
        hasLandQuality(card, quality, seats, turnState)))) return false
  if (hasKeyword(attackerCharacteristics, 'Shadow')
    !== hasKeyword(blockerCharacteristics, 'Shadow')
    && !(hasKeyword(attackerCharacteristics, 'Shadow') && blocksAsThough(blockerCharacteristics, attackerCharacteristics, 'Shadow'))) return false
  if (hasKeyword(attackerCharacteristics, 'Horsemanship')
    !== hasKeyword(blockerCharacteristics, 'Horsemanship')) return false
  return !hasKeyword(attackerCharacteristics, 'Skulk')
    || power <= attackerCharacteristics.power
}
