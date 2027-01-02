// CR 614.4 & CR 614.12: Virtual battlefield lookahead for permanents entering the battlefield.
// Determines how a permanent would exist on the battlefield taking into account:
//   1) pre-existing continuous effects on the battlefield (excluding other simultaneously entering permanents, CR 614.4);
//   2) the entering permanent's own static continuous effects that would apply once on the battlefield (CR 614.12);
//   3) choices already made as the permanent enters (CR 614.12a, e.g. Metallic Mimic's chosenCreatureType).
import { isFaceDownPermanent } from '../faces/face-down-identity.mjs'
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { scalingBonusContinuousEffects, state } from '../rules-characteristics/shared.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'

export function buildEnteringBattlefieldContext(
  seats,
  turnState,
  card,
  controllerSeatId,
  { enteringIds = null, includeOwnStatics = true } = {},
) {
  if (!Array.isArray(seats) || !card) {
    return { seats: seats ?? [], turnState: turnState ?? {}, effects: turnState?.continuousEffects ?? [] }
  }
  const otherEnteringIds = new Set()
  if (enteringIds) {
    for (const id of enteringIds) {
      if (typeof id === 'string' && id !== card.id) otherEnteringIds.add(id)
    }
  }
  const resolvedSeatId = Number.isSafeInteger(controllerSeatId)
    ? controllerSeatId
    : seats.find((seat) => (seat.battlefieldCards ?? []).some((perm) => perm.id === card.id))?.id ?? null

  const virtualSeats = seats.map((seat) => {
    const current = seat.battlefieldCards ?? []
    const filtered = otherEnteringIds.size > 0
      ? current.filter((perm) => !otherEnteringIds.has(perm.id))
      : current
    const hasCard = filtered.some((perm) => perm.id === card.id)
    if (seat.id === resolvedSeatId && !hasCard) {
      return { ...seat, battlefieldCards: [...filtered, card] }
    }
    if (filtered !== current) {
      return { ...seat, battlefieldCards: filtered }
    }
    return seat
  })

  const baseEffects = (turnState?.continuousEffects ?? []).filter((effect) =>
    !otherEnteringIds.has(effect?.sourceCardId))

  let ownEffects = []
  if (includeOwnStatics && !isFaceDownPermanent(card) && Number.isSafeInteger(resolvedSeatId)) {
    const hasOwnInBase = baseEffects.some((effect) => effect?.isCardRuleEffect === true && effect.sourceCardId === card.id)
    if (!hasOwnInBase) {
      const definition = state.characteristicDefinitionOf?.(card) ?? null
      const rawEffects = [
        ...(Array.isArray(definition?.continuousEffects) ? definition.continuousEffects.map((e) => structuredClone(e)) : []),
        ...scalingBonusContinuousEffects(card, definition),
      ]
      const ts = Number.isSafeInteger(card.battlefieldTimestamp)
        ? card.battlefieldTimestamp
        : (Number.isSafeInteger(turnState?.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 999999)
      const affectedKey = (effect) => JSON.stringify([effect.targetSelector ?? null, effect.affected ?? null, effect.when ?? null])
      const removal = rawEffects.find((effect) => effect.ability === undefined && effect.operation?.type === 'removeAllAbilities')
      const sharedAbility = (effect) => (removal && effect.ability === undefined && affectedKey(effect) === affectedKey(removal)
        ? { ability: 'losesAllAbilities' } : {})
      ownEffects = rawEffects
        .filter((effect) => effect.duration !== 'whileSourceInGraveyard'
          && (effect.requiredSourceCounterAtLeast === undefined
            || getCounterAmount(card, effect.requiredSourceCounterType) >= effect.requiredSourceCounterAtLeast))
        .map((effect, index) => ({
          ...effect,
          ...sharedAbility(effect),
          id: `entering-own:${card.id}:${effect.id ?? index}`,
          sourceCardId: card.id,
          controllerSeatId: resolvedSeatId,
          duration: effect.duration ?? 'whileSourceOnBattlefield',
          timestamp: ts,
          isCardRuleEffect: true,
        }))
    }
  }

  const effects = ownEffects.length > 0 ? [...baseEffects, ...ownEffects] : baseEffects
  const virtualTurnState = turnState
    ? (effects === turnState.continuousEffects && otherEnteringIds.size === 0
      ? turnState
      : {
        ...turnState,
        continuousEffects: effects,
        ...(Array.isArray(turnState.replacementEffects) && otherEnteringIds.size > 0
          ? { replacementEffects: turnState.replacementEffects.filter((effect) => !otherEnteringIds.has(effect?.sourceCardId)) }
          : {}),
      })
    : { continuousEffects: effects }

  return { seats: virtualSeats, turnState: virtualTurnState, effects }
}

export function deriveEnteringCardCharacteristics(
  seats,
  turnState,
  card,
  controllerSeatId,
  options = {},
) {
  const ctx = buildEnteringBattlefieldContext(seats, turnState, card, controllerSeatId, options)
  return deriveCardCharacteristics(card, ctx.effects, ctx.seats, ctx.turnState)
}

export function enteringPermanentLostEntryAbilities(
  seats,
  turnState,
  card,
  controllerSeatId,
  options = {},
) {
  if (!turnState || !Array.isArray(seats) || seats.length === 0 || !card || isFaceDownPermanent(card)) {
    return false
  }
  const derived = deriveEnteringCardCharacteristics(seats, turnState, card, controllerSeatId, options)
  if (derived.abilitiesRemoved === true || derived.rulesTextAbilitiesRemoved === true) {
    return true
  }
  const [cardTypes = ''] = String(derived.typeLine ?? '').split(/\s+[—-]\s+/, 1)
  if (/\bLand\b/i.test(cardTypes) && derived.landsAbilitiesExceptManaRemoved === true) {
    return true
  }
  return false
}
