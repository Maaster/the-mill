import { currentManaValue, printedManaCost } from '../engine/object-characteristics.mjs'
import { deriveCardCharacteristics, isCreature } from '../rules-characteristics.mjs'

// The permanents an activation's costs used, as binding entries for a
// compiled program's seed bindings. Their characteristics are taken as the
// cost is paid (last known information).
const COST_BINDINGS = {
  costSacrificedCreature: ({ seats, turnState, sacrificedPermanents }) => {
    for (const permanent of sacrificedPermanents ?? []) {
      if (!permanent?.card) continue
      const characteristics = deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(permanent.card, characteristics)) continue
      return { cardId: permanent.card.id, seatId: permanent.seat?.id,
        amount: Number.isSafeInteger(characteristics.power) ? Math.max(0, characteristics.power) : 0 }
    }
    return null
  },
  costTappedCreatures: ({ seats, turnState, sacrificedPermanents }) => {
    const entries = (sacrificedPermanents ?? []).flatMap((permanent) => {
      if (!permanent?.card) return []
      const characteristics = deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(permanent.card, characteristics)) return []
      const creatureTypes = (characteristics.typeLine?.split(/\s+[—-]\s+/, 2)[1] ?? '').split(/\s+/).filter(Boolean)
      return [{ cardId: permanent.card.id, seatId: permanent.seat?.id, creatureTypes: creatureTypes.slice(0, 40) }]
    })
    return entries.length > 0 ? entries : null
  },
  costSacrificedCreatures: ({ seats, turnState, sacrificedPermanents }) => {
    const entries = (sacrificedPermanents ?? []).flatMap((permanent) => {
      if (!permanent?.card) return []
      const characteristics = deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState)
      return [{ cardId: permanent.card.id, seatId: permanent.seat?.id,
        amount: Number.isSafeInteger(characteristics.power) ? characteristics.power : 0 }]
    })
    return entries.length > 0 ? entries : null
  },
  costSacrificedArtifact: ({ seats, turnState, sacrificedPermanents }) => {
    const artifact = (sacrificedPermanents ?? []).find((permanent) => permanent?.card && /\bArtifact\b/i.test(
      deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState).typeLine))
    return artifact ? { cardId: artifact.card.id, seatId: artifact.seat?.id,
      amount: currentManaValue(artifact.card) } : null
  },
  costMilledCard: ({ milledCard }) => milledCard
    ? { cardId: milledCard.id, manaCost: printedManaCost(milledCard).slice(0, 100) }
    : null,
  costSacrificedLand: ({ sacrificedLand }) => sacrificedLand?.card
    ? { cardId: sacrificedLand.card.id, seatId: sacrificedLand.seat?.id, typeLine: sacrificedLand.card.type_line ?? '' }
    : null,
}

export function resolveCostBindings(bindings, costs) {
  return Object.fromEntries(Object.entries(bindings).flatMap(([name, value]) => {
    if (typeof value !== 'string' || !COST_BINDINGS[value]) return [[name, value]]
    const entry = COST_BINDINGS[value](costs)
    return entry === null ? [] : [[name, entry]]
  }))
}
