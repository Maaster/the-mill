import { cardHasRule } from '../card-rules.mjs'
import { parsePrintedManaCost as offeringSacrificedCostOf } from '../engine/activation-cost-helpers.mjs'
import { getMonkClassSecondSpellReduction } from '../engine/domains/zone-statics-and-locks.mjs'
import { matchesObject } from '../engine/filters.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasCreatureSubtype,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'

export function applySpellCostReductions({
  seats,
  turnState,
  actorSeatId,
  card,
  sourceZone,
  landImpulsePermission,
  cardGraveyardCastPermission,
  targets,
  targetCardId,
  emerged,
  emergeSacrifice,
  emergeSacrificedToughness,
  harmonizeTapped,
  offeringSacrifice,
  manaCost,
}) {
  if (sourceZone === 'landImpulse' && Number.isSafeInteger(landImpulsePermission?.genericCostReduction)
    && landImpulsePermission.genericCostReduction > 0) {
    manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - landImpulsePermission.genericCostReduction)
  }
  // P6.5E (Monk Class): The second spell you cast each turn costs {1} less to cast.
  const monkClassReduction = getMonkClassSecondSpellReduction(
    seats, turnState, actorSeatId,
    (turnState.spellsCastThisTurn ?? []).filter((e) => e.seatId === actorSeatId).length,
    { cardHasRule, hasLostAllAbilities },
  )
  if (monkClassReduction > 0) {
    manaCost.generic = (manaCost.generic ?? 0) - monkClassReduction
  }
  // RV47 (601.2f): from here on a generic reduction may take `manaCost.generic` below 0: what it takes off too much counts against the
  // increases that follow, and after the last of them (before the minimum costs) it becomes 0 at least.
  if (sourceZone === 'landImpulse' && landImpulsePermission?.grantUndaunted === true) {
    const opponentsCount = seats.filter((s) => s.id !== actorSeatId && !s.isEliminated && s.occupied !== false).length
    manaCost.generic = (manaCost.generic ?? 0) - opponentsCount
  }
  // B1: conditional cost increase on a graveyard cast permission (Mavinda: "+{8} unless targeting a creature you control").
  if (sourceZone === 'graveyardPermission' && cardGraveyardCastPermission && card.graveyardCastPermission?.costIncreaseUnlessTarget) {
    const { filter: reqFilter, mana: extraMana } = card.graveyardCastPermission.costIncreaseUnlessTarget
    const chosenTargetIds = [targetCardId, targets.secondTargetCardId, targets.thirdTargetCardId,
      ...(Array.isArray(targets.targetCardIds) ? targets.targetCardIds : [])].filter((id) => typeof id === 'string')
    const hasMatchingTarget = chosenTargetIds.some((id) => {
      const found = findBattlefieldCard(seats, id)
      return Boolean(found && matchesObject({ seats, turnState, bindings: {}, subject: null,
        stackObject: { controllerSeatId: actorSeatId, sourceCardId: card.id } }, found.card, found.seat, reqFilter))
    })
    if (!hasMatchingTarget) {
      for (const [color, amount] of Object.entries(extraMana ?? {})) {
        if (Number.isSafeInteger(amount) && amount > 0) manaCost[color] = (manaCost[color] ?? 0) + amount
      }
    }
  }
  if (emerged) {
    // (A token has a mana value only as a copy of a card, 202.3b.)
    const sacrificedManaValue = emergeSacrifice.card.cmc ?? (emergeSacrifice.card.isToken === true ? 0 : undefined)
    if (!Number.isSafeInteger(sacrificedManaValue) || sacrificedManaValue < 0) {
      return { ok: false, error: 'The sacrificed creature needs a numeric mana value for Emerge.' }
    }
    manaCost.generic = (manaCost.generic ?? 0) - sacrificedManaValue
  }
  if (harmonizeTapped) {
    const power = deriveCardCharacteristics(harmonizeTapped.card, turnState.continuousEffects ?? [], seats, turnState).power
    manaCost.generic = (manaCost.generic ?? 0) - Math.max(0, Number.isSafeInteger(power) ? power : 0)
  }
  const offeringSacrificedManaCost = (sacrificed) => (typeof sacrificed.mana_cost === 'string' && sacrificed.mana_cost.trim() !== ''
    ? offeringSacrificedCostOf(sacrificed.mana_cost) : null)
  if (offeringSacrifice) {
    const sacrificedManaValue = offeringSacrifice.card.cmc ?? (offeringSacrifice.card.isToken === true ? 0 : undefined)
    if (!Number.isSafeInteger(sacrificedManaValue) || sacrificedManaValue < 0) {
      return { ok: false, error: 'The sacrificed creature needs a numeric mana value for Offering.' }
    }
    // B29: the difference in mana costs, mana cost including color (702.48a): each colored symbol of the sacrificed creature's
    // mana cost reduces that color, else generic mana (118.7c); its generic and hybrid symbols reduce generic mana.
    const sacrificedCost = offeringSacrificedManaCost(offeringSacrifice.card)
    if (sacrificedCost) {
      let genericReduction = (sacrificedCost.generic ?? 0) + (sacrificedCost.hybrid?.length ?? 0)
      for (const color of ['white', 'blue', 'black', 'red', 'green', 'colorless']) {
        const amount = sacrificedCost[color] ?? 0
        const reduced = Math.min(manaCost[color] ?? 0, amount)
        if (reduced > 0) manaCost[color] -= reduced
        genericReduction += amount - reduced
      }
      manaCost.generic = (manaCost.generic ?? 0) - genericReduction
    } else manaCost.generic = (manaCost.generic ?? 0) - sacrificedManaValue
  }
  return { ok: true }
}

const CARD_TYPES = Object.freeze({ artifacts: 'Artifact', enchantments: 'Enchantment', planeswalkers: 'Planeswalker' })
const OUTLAW_TYPES = Object.freeze(['Assassin', 'Mercenary', 'Pirate', 'Rogue', 'Warlock'])
export const AFFINITY_NONCREATURE_SUBTYPES = Object.freeze(['Equipment', 'Food', 'Gate', 'Town', 'Plains', 'Island',
  'Swamp', 'Mountain', 'Forest'])

export function isSupportedAffinity(affinityFor) {
  return typeof affinityFor === 'string'
    && (Object.hasOwn(CARD_TYPES, affinityFor) || ['creatures', 'slivers', 'outlaws', 'historic', 'artifactCreatures'].includes(affinityFor)
      || /^[A-Z][a-z]+$/.test(affinityFor))
}

// Whether a permanent (with its derived characteristics) counts for the affinity.
export function countsForAffinity(affinityFor, permanent, characteristics) {
  const typeLine = String(characteristics?.typeLine ?? permanent?.type_line ?? '')
  if (Object.hasOwn(CARD_TYPES, affinityFor)) return new RegExp(`\\b${CARD_TYPES[affinityFor]}\\b`, 'i').test(typeLine)
  if (affinityFor === 'creatures') return isCreature(permanent, characteristics)
  // O20F: "Affinity for outlaws": each Assassin, Mercenary, Pirate, Rogue and/or Warlock you control.
  if (affinityFor === 'outlaws') return isCreature(permanent, characteristics)
    && OUTLAW_TYPES.some((type) => hasCreatureSubtype(permanent, type, characteristics))
  // O22: "Affinity for historic permanents": an artifact, a legendary permanent or a Saga.
  if (affinityFor === 'historic') return /\bArtifact\b/i.test(typeLine) || /\bLegendary\b/i.test(typeLine) || /\bSaga\b/i.test(typeLine)
  // W1L: "Affinity for artifact creatures".
  if (affinityFor === 'artifactCreatures') return /\bArtifact\b/i.test(typeLine) && isCreature(permanent, characteristics)
  if (affinityFor === 'slivers') return isCreature(permanent, characteristics) && hasCreatureSubtype(permanent, 'Sliver', characteristics)
  if (AFFINITY_NONCREATURE_SUBTYPES.includes(affinityFor)) {
    const subtypes = typeLine.split(/\s+[—-]\s+/).slice(1).join(' ').split(/\s+/)
    return subtypes.includes(affinityFor)
  }
  return hasCreatureSubtype(permanent, affinityFor, characteristics)
}

