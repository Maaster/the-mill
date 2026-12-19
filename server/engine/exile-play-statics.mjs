// B14: static play/cast permissions from exile ("You may play cards exiled with this Class",
// "During your turn, you may play cards you don't own with stash counters on them from exile",
// "Once each turn, you may cast a spell ... from among cards exiled with Maralen this turn without paying its mana cost",
// "You may cast Dinosaur creature spells from among cards you own exiled with this creature. If you cast a spell this way, that creature enters with a finality counter on it", etc.).
// Per-turn usage is stored under a Symbol on `turnState` so serialized snapshots stay unchanged.

import { cardHasRule, getPlayerStatics } from '../card-rules.mjs'
import { findPlayerEffects } from '../rules-state/player-effects.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { hasPlayableLandBack } from '../faces/face-facts.mjs'
import { matchesObject } from './filters.mjs'
import { preferredPermission } from './spell-cast-helpers.mjs'
import { isExiledWithEarlierObject, getExiledCardMeta } from './exile-and-escape-helpers.mjs'
import { emblemExilePlayPermissions } from './domains/planeswalkers-and-loyalty.mjs'
import { p64aExilePlayConditionHolds } from './domains/turn-event-tracking.mjs'
import { findShareTheSpoilsGrants } from './domains/zone-and-target-rules.mjs'
import { abilityLoss } from '../rules-characteristics.mjs'

const EXILE_PLAY_USES = Symbol.for('mtg.exilePlayStaticUses')

function usedSourcesThisTurn(turnState) {
  const bucket = turnState?.[EXILE_PLAY_USES]
  if (!bucket || bucket.turnNumber !== turnState?.turnNumber || !Array.isArray(bucket.sourceIds)) return new Set()
  return new Set(bucket.sourceIds)
}

export function useExilePlayStatic(turnState, grant) {
  if (!turnState || !Object.isExtensible(turnState) || !grant) return
  if (grant.courtOfLocthwainFreeCast === true) {
    const effects = turnState.playerEffects ?? []
    const match = effects.find((e) => e.kind === 'courtOfLocthwainFreeCast'
      && e.seatId === grant.controllerSeatId
      && e.sourceCardId === grant.sourceCardId
      && (e.sourceExits ?? 0) === (grant.sourceExits ?? 0)
      && (e.amount ?? 0) > 0)
    if (match) match.amount = Math.max(0, (match.amount ?? 0) - 1)
    return
  }
  if (!grant.oncePerTurn || !grant.sourceCardId) return
  const current = turnState[EXILE_PLAY_USES]
  const prev = current && current.turnNumber === turnState.turnNumber && Array.isArray(current.sourceIds)
    ? current.sourceIds : []
  const key = `${grant.sourceCardId}\0${grant.sourceExits ?? 0}`
  turnState[EXILE_PLAY_USES] = { turnNumber: turnState.turnNumber, sourceIds: [...prev, key].slice(-100) }
}

// RV47: of several, the one `preferredPermission` chooses; `paid` when the player sent a payment for a permission's additional cost.
export function exilePlayStatic(seats, turnState, card, actorSeatId, forLand = false, paid = false) {
  if (!card || !Array.isArray(seats)) return null
  const exileSeat = seats.find((seat) => (seat.exileCards ?? []).some((entry) => entry.id === card.id))
  if (!exileSeat) return null
  const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id
  const owner = seats.find((s) => s.id === ownerSeatId) ?? exileSeat
  const frontTypeLine = String(card.card_faces?.[0]?.type_line ?? card.type_line ?? '').split('//', 1)[0]
  const isLand = /\bLand\b/i.test(frontTypeLine)
  // RV44S: a modal double-faced card may be played as its land back face (712.12).
  if (forLand && !isLand && !hasPlayableLandBack(card)) return null
  if (!forLand && isLand) return null
  const used = usedSourcesThisTurn(turnState)
  const statics = getPlayerStatics(seats, turnState ?? {}, actorSeatId)
  const matching = []
  for (const grant of [...(statics.exilePlayPermissions ?? []), ...emblemExilePlayPermissions(turnState, actorSeatId)]) {
    if (grant.duringYourTurn === true && turnState?.activeSeatId !== actorSeatId) continue
    if (grant.oncePerTurn === true && used.has(`${grant.sourceCardId}\0${grant.sourceExits ?? 0}`)) continue
    if (forLand && grant.allowLandPlay !== true) continue
    if (grant.linkedToSource === true && (card.exiledWithCardId !== grant.sourceCardId
      || isExiledWithEarlierObject(card, grant.sourceCardId, grant.sourceExits))) continue
    if (typeof grant.withCounter === 'string' && !(Number(card.counters?.[grant.withCounter] ?? 0) > 0)) continue
    if (grant.ownedByControllerOnly === true && ownerSeatId !== actorSeatId) continue
    if (grant.notOwnedByController === true && ownerSeatId === actorSeatId) continue
    const meta = getExiledCardMeta(card)
    if (grant.exiledByYourAbility === true && (meta?.exiledBySeatId ?? card.exiledBySeatId) !== actorSeatId) continue
    if (grant.onlyExiledThisTurn === true && (meta?.exiledTurnNumber ?? card.exiledTurnNumber) !== turnState?.turnNumber) continue
    if (!forLand && grant.cards !== undefined) {
      const ctx = {
        seats, turnState: turnState ?? {}, bindings: {}, subject: null,
        stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId },
      }
      if (!matchesObject(ctx, card, owner, grant.cards)) continue
    }
    matching.push(grant)
  }
  // P6.3E: Draugr Necromancer, Valgavoth Terror Eater, and Court of Locthwain exile-play grants.
  const actorSeat = seats.find((s) => s.id === actorSeatId)
  for (const perm of actorSeat?.battlefieldCards ?? []) {
    if (!forLand && ownerSeatId !== actorSeatId && getCounterAmount(card, 'ice') > 0
      && cardHasRule(perm, 'exilePlayIceCounterSnowMana', seats, turnState) === true) {
      matching.push({
        controllerSeatId: actorSeatId,
        sourceCardId: perm.id,
        sourceExits: perm.battlefieldExits ?? 0,
        snowManaAsAnyColor: true,
      })
    }
    if (turnState?.activeSeatId === actorSeatId
      && card.exiledWithCardId === perm.id
      && !isExiledWithEarlierObject(card, perm.id, perm.battlefieldExits ?? 0)
      && cardHasRule(perm, 'exilePlayLinkedPayLifeYourTurn', seats, turnState) === true) {
      matching.push({
        controllerSeatId: actorSeatId,
        sourceCardId: perm.id,
        sourceExits: perm.battlefieldExits ?? 0,
        allowLandPlay: true,
        free: true,
        payLifeEqualToManaValue: true,
      })
    }
  }
  if (!forLand && turnState) {
    for (const effect of findPlayerEffects(turnState, 'courtOfLocthwainFreeCast', actorSeatId)) {
      if ((effect.amount ?? 0) <= 0) continue
      if (card.exiledWithCardId !== effect.sourceCardId
        || isExiledWithEarlierObject(card, effect.sourceCardId, effect.sourceExits ?? 0)) continue
      matching.push({
        controllerSeatId: actorSeatId,
        sourceCardId: effect.sourceCardId,
        sourceExits: effect.sourceExits ?? 0,
        free: true,
        courtOfLocthwainFreeCast: true,
      })
    }
  }
  if (p64aExilePlayConditionHolds(turnState, card, actorSeatId)) {
    matching.push({
      controllerSeatId: actorSeatId,
      sourceCardId: card.p64aExilePlayCondition.sourceCardId ?? card.id,
      sourceExits: card.p64aExilePlayCondition.sourceExits ?? 0,
      allowLandPlay: true,
    })
  }
  // P6.5B (Possibility Technician): playable from exile as long as controller controls a permanent of subtype (e.g. Kavu).
  if (card.p65bPlayIfControlsSubtype && card.p65bPlayIfControlsSubtype.seatId === actorSeatId
    && typeof card.p65bPlayIfControlsSubtype.subtype === 'string') {
    const wantedSub = card.p65bPlayIfControlsSubtype.subtype
    const hasSub = (actorSeat?.battlefieldCards ?? []).some((perm) =>
      matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null, stackObject: { controllerSeatId: actorSeatId } },
        perm, actorSeat, { subtype: wantedSub }))
    if (hasSub) {
      matching.push({
        controllerSeatId: actorSeatId,
        sourceCardId: card.id,
        sourceExits: 0,
        allowLandPlay: true,
      })
    }
  }
  // P6.4E: Share the Spoils — during each player's turn, they may play/cast linked exiled cards using any color mana.
  for (const grant of findShareTheSpoilsGrants(seats, turnState, card, actorSeatId, cardHasRule, abilityLoss)) {
    matching.push(grant)
  }
  return preferredPermission(matching, { paid })
}
