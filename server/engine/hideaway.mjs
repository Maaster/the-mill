// RV45: Hideaway (702.75) and the abilities that let a player play the card it exiled.
//
// "You may play the exiled card without paying its mana cost" is done while the ability resolves (608.2g): a spell is cast then,
// whatever its type; a land is played then, if it is that player's turn and they have a land play left (305.2, 305.3). A card that
// isn't played stays exiled, and nobody may play it later.
import { deriveCardCharacteristics, findBattlefieldCard, getLandRulesDefinition, isCreature } from '../rules-characteristics.mjs'
import { isTransformingCard } from '../faces/face-facts.mjs'
import { attackedThisTurn } from '../../shared/attacked-key.ts'

// "... if you attacked with three or more creatures this turn" and the like: structured diagnostic with exact counts.
export function diagnoseLandCondition(seats, turnState, seatId, condition) {
  const seat = seats.find((item) => item.id === seatId)
  if (!seat || !condition) return { ok: true, error: null, details: null }
  const characteristicsOf = (card) => deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
  const players = seats.filter((player) => !player.isEliminated)
  switch (condition?.type) {
    case 'attackedWithCreatureCountAtLeast': {
      const recorded = turnState.attackedCreatureEntriesThisTurn?.filter((entry) => entry.seatId === seatId).map((entry) => entry.cardId)
      const attackers = recorded ?? seat.battlefieldCards.filter((permanent) => attackedThisTurn(turnState, permanent)
        && isCreature(permanent, characteristicsOf(permanent))).map((permanent) => permanent.id)
      const currentCount = new Set(attackers).size
      const ok = currentCount >= condition.minimum
      return {
        ok,
        error: ok ? null : `That ability requires you to have attacked with at least ${condition.minimum} creatures this turn.`,
        details: { type: condition.type, attackedCount: currentCount, required: condition.minimum },
      }
    }
    case 'hideawayLegendaryCreaturesAtLeast': {
      const count = seat.battlefieldCards.filter((permanent) => {
        const characteristics = characteristicsOf(permanent)
        return isCreature(permanent, characteristics) && /\bLegendary\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
      }).length
      const ok = count >= condition.minimum
      return {
        ok,
        error: ok ? null : 'That ability requires you to control four or more legendary creatures.',
        details: { type: condition.type, legendaryCreatureCount: count, required: condition.minimum },
      }
    }
    case 'hideawayAllPlayersEmptyHand': {
      const playersWithCards = players
        .filter((player) => (player.handCards?.length ?? player.handCount ?? 0) > 0)
        .map((player) => ({ seatId: player.id, playerName: player.playerName ?? `Player ${player.id}`, handCount: player.handCards?.length ?? player.handCount ?? 0 }))
      const ok = playersWithCards.length === 0
      return {
        ok,
        error: ok ? null : 'That ability requires each player to have no cards in hand.',
        details: { type: condition.type, playersWithCards },
      }
    }
    case 'hideawayControlledCreaturePowerAtLeast': {
      let totalPower = 0
      const creatures = []
      for (const permanent of seat.battlefieldCards) {
        const characteristics = characteristicsOf(permanent)
        if (!isCreature(permanent, characteristics)) continue
        if (!Number.isSafeInteger(characteristics.power)) {
          return {
            ok: false,
            error: 'A creature you control has unknown power, so total creature power cannot be checked.',
            details: { type: condition.type, unknownPowerCardId: permanent.id, unknownPowerCardName: permanent.name, required: condition.minimum },
          }
        }
        totalPower += characteristics.power
        creatures.push({ id: permanent.id, name: permanent.name, power: characteristics.power })
      }
      const ok = totalPower >= condition.minimum
      return {
        ok,
        error: ok ? null : 'That ability requires creatures you control to have total power 10 or greater.',
        details: { type: condition.type, currentTotalPower: totalPower, requiredTotalPower: condition.minimum, creatures },
      }
    }
    case 'hideawayLibrarySizeAtMost': {
      const size = (player) => (Array.isArray(player.mainDeck) ? player.mainDeck.length : Number.isSafeInteger(player.deckCount) ? player.deckCount : Infinity)
      const librarySizes = players.map((player) => ({ seatId: player.id, playerName: player.playerName ?? `Player ${player.id}`, librarySize: size(player) }))
      const smallestLibrarySize = librarySizes.reduce((min, item) => Math.min(min, item.librarySize), Infinity)
      const ok = smallestLibrarySize <= condition.maximum
      return {
        ok,
        error: ok ? null : 'That ability requires a library to have twenty or fewer cards.',
        details: { type: condition.type, smallestLibrarySize, maximumAllowed: condition.maximum, librarySizes },
      }
    }
    case 'hideawayOpponentDamageAtLeast': {
      const opponentDamage = players
        .filter((player) => player.id !== seatId)
        .map((player) => ({ seatId: player.id, playerName: player.playerName ?? `Player ${player.id}`, damageDealtThisTurn: turnState.damageDealtToSeatsThisTurn?.[player.id] ?? 0 }))
      const maxDamage = opponentDamage.reduce((max, item) => Math.max(max, item.damageDealtThisTurn), 0)
      const ok = maxDamage >= condition.minimum
      return {
        ok,
        error: ok ? null : 'That ability requires an opponent to have been dealt at least 7 damage this turn.',
        details: { type: condition.type, maxOpponentDamageThisTurn: maxDamage, required: condition.minimum, opponentDamage },
      }
    }
    default:
      return { ok: true, error: null, details: null }
  }
}

// "... if you attacked with three or more creatures this turn" and the like: the error, or null.
export function landConditionError(seats, turnState, seatId, condition) {
  return diagnoseLandCondition(seats, turnState, seatId, condition).error
}

// The condition printed in the resolving land ability's effect ("You may play the exiled card ... if ..."): it must hold as the ability
// resolves (608.2c), not only as it was activated.
export function hideawayConditionHolds(ctx) {
  const { stackObject, seats, turnState } = ctx
  const ability = (getLandRulesDefinition(stackObject.cardSnapshot)?.activatedAbilities ?? []).find((item) =>
    item.instructions?.some((instruction) => instruction?.program?.some((step) => step.op === 'grantHideawayPlay')))
  return landConditionError(seats, turnState, stackObject.controllerSeatId, ability?.activationCondition) === null
}

const exitsOf = (stackObject) => (stackObject?.cardSnapshot?.id === stackObject?.sourceCardId ? stackObject?.cardSnapshot?.battlefieldExits ?? 0 : undefined)

// Links a card exiled with Hideaway to its permanent: to this object, not to a later one of the same card (400.7, 607.2a).
export function linkHiddenCard(card, stackObject, sourceCardId) {
  card.isHideawayFaceDown = true
  card.hideawaySourceCardId = sourceCardId
  const exits = sourceCardId === stackObject.sourceCardId ? exitsOf(stackObject) : undefined
  // Without it: the permanent's first object.
  if (exits > 0) card.hideawaySourceExits = exits
  else delete card.hideawaySourceExits
}

// "The exiled card": every card exiled by a Hideaway ability of the resolving ability's source (607.3), in whichever player's exile.
export function hiddenCardsOf(ctx) {
  const { sourceCardId } = ctx.stackObject
  const exits = exitsOf(ctx.stackObject)
  return ctx.seats.flatMap((seat) => (seat.exileCards ?? []).filter((card) => card.isHideawayFaceDown === true
    && card.hideawaySourceCardId === sourceCardId
    && (exits === undefined || (card.hideawaySourceExits ?? 0) === exits)).map((card) => ({ seat, card })))
}

// The faces a card can be played with as a land (undefined: a card with one face).
export function landFaces(card) {
  const isLandType = (typeLine) => /\bLand\b/i.test(String(typeLine ?? '').split(/\s+[—-]\s+/)[0])
  if (!Array.isArray(card.card_faces) || card.card_faces.length < 2) return isLandType(card.type_line) ? [undefined] : []
  // 712.8a: a transforming card is played with its front face only.
  return card.card_faces.flatMap((face, index) => (isLandType(face.type_line) && (index === 0 || !isTransformingCard(card)) ? [index] : []))
}
