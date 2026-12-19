// Combat (attack / block / crew / saddle / defender / exert / enlist) trigger predicate matcher.
// Tier 1 module — imports no sibling with cycles under server/rules-triggers/.

import { wasCreatureForcedToAttackThisCombat } from '../engine/domains/combat-statics.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, isCreature } from '../rules-characteristics.mjs'
import { matchesEnteringCard } from '../rules-state.mjs'

export function matchCombatPredicates(matchCtx) {
  const { seats, turnState, events, event, definition, attackNumberThisTurnByEvent } = matchCtx
  if (definition.requires.firstCrewThisTurn === true
    && event.firstCrewThisTurn !== true) return false
  if (definition.requires.crewCount !== undefined
    && event.crewCount !== definition.requires.crewCount) return false
  if (definition.requires.crewedByAssassinThisTurn === true
    && findBattlefieldCard(seats, definition.sourceCardId)?.card
      .crewedByAssassinTurnNumber !== turnState.turnNumber) return false
  if (definition.requires.firstCombatPhase === true
    && turnState.combatPhaseNumber !== 1) return false
  if (definition.requires.firstAttackThisTurn === true
    && attackNumberThisTurnByEvent.get(event) !== 1) return false
  if (definition.requires.attackTargetIsMonarch === true
    && turnState.monarchSeatId !== event.defenderSeatId) return false
  if (definition.requires.attackTargetHasMostLife === true) {
    const defendingSeatId = event.defenderSeatId ?? event.targetSeatId
    const defendingSeat = seats.find((seat) =>
      seat.id === defendingSeatId && !seat.isEliminated)
    const mostLife = Math.max(...seats
      .filter((seat) => !seat.isEliminated)
      .map((seat) => seat.lifeTotal))
    if (!defendingSeat || !Number.isFinite(mostLife)
      || defendingSeat.lifeTotal < mostLife) return false
  }
  if (definition.requires.otherCardDeathtouch === true) {
    const otherCard = findBattlefieldCard(seats, event.otherCardId)
    const otherCharacteristics = otherCard
      ? deriveCardCharacteristics(
        otherCard.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      : null
    if (!otherCharacteristics?.keywords.some((keyword) =>
      typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en') === 'deathtouch')) return false
  }
  if (definition.requires.otherAttackingCreature === true) {
    const hasOtherAttacker = (turnState.attackers ?? []).some((attacker) => {
      if (attacker.cardId === event.cardId) return false
      const other = findBattlefieldCard(seats, attacker.cardId)
      if (!other || other.seat.id !== definition.controllerSeatId) return false
      const characteristics = deriveCardCharacteristics(
        other.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      return isCreature(other.card, characteristics)
    })
    if (!hasOtherAttacker) return false
  }
  if (definition.requires.noOtherAttackingCreature === true
    && (turnState.attackers ?? []).some((attacker) => {
      if (attacker.cardId === event.cardId) return false
      const other = findBattlefieldCard(seats, attacker.cardId)
      return other?.seat.id === event.seatId
    })) return false
  if (definition.requires.anyOtherAttackingCreature === true
    && !(turnState.attackers ?? []).some((attacker) =>
      attacker.cardId !== event.cardId
      && findBattlefieldCard(seats, attacker.cardId))) return false
  if (definition.requires.attackingCreaturesAtLeast !== undefined) {
    const attackingCardIds = new Set((turnState.attackers ?? [])
      .filter((attacker) => {
        const permanent = findBattlefieldCard(seats, attacker.cardId)
        return permanent?.seat.id === definition.controllerSeatId
          && isCreature(permanent.card, deriveCardCharacteristics(
            permanent.card,
            turnState.continuousEffects ?? [],
            seats,
            turnState,
          ))
      })
      .map((attacker) => attacker.cardId))
    if (!Number.isSafeInteger(definition.requires.attackingCreaturesAtLeast)
      || attackingCardIds.size < definition.requires.attackingCreaturesAtLeast) return false
  }
  if (definition.requires.firstAttackEvent === true && event.attackIndex !== 0) return false
  if (definition.requires.attackTargetPlayer === true
    && !Number.isSafeInteger(event.targetSeatId)) return false
  if (definition.requires.attackingOpponentUnblocked === true
    && (event.targetSeatId !== definition.controllerSeatId
      || event.seatId === definition.controllerSeatId)) return false
  if (definition.requires.declareAttackersStep === true
    && turnState.step !== 'declareAttackers') return false
  // AD1: "Whenever you attack with one or more (N or more) <creatures>".
  if (definition.event.attackers) {
    const { where, atLeast = 1 } = definition.event.attackers
    const owner = { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId }
    const matching = (event.attackerCardIds ?? []).filter((cardId) => !where
      || matchesEnteringCard(seats, turnState, owner, where, { cardId }))
    if (matching.length < atLeast) return false
  }
  // TR1: what the attackers attack: a player, or a player or planeswalker.
  if (definition.event.attackedTarget) {
    const attackedEntry = typeof event.targetCardId === 'string' ? findBattlefieldCard(seats, event.targetCardId) : null
    const attackedCard = attackedEntry?.card ?? null
    const attacksPlayer = Number.isSafeInteger(event.targetSeatId) && typeof event.targetCardId !== 'string'
    const attacksPlaneswalker = Boolean(attackedCard) && /\bPlaneswalker\b/i.test(deriveCardCharacteristics(attackedCard,
      turnState.continuousEffects ?? [], seats, turnState).typeLine ?? '')
    if (definition.event.attackedTarget === 'yourPlaneswalker') {
      if (!attacksPlaneswalker || attackedEntry?.seat.id !== definition.controllerSeatId) return false
    } else if (!attacksPlayer && !(definition.event.attackedTarget === 'playerOrPlaneswalker' && attacksPlaneswalker)) return false
  }
  // AT1: whom it attacks. "You or a planeswalker you control" leaves out battles.
  if (definition.event.attackedDefender) {
    const defender = definition.event.attackedDefender
    const attackedCard = typeof event.targetCardId === 'string' ? findBattlefieldCard(seats, event.targetCardId)?.card : null
    const attackedPlaneswalker = attackedCard
      && /\bPlaneswalker\b/i.test(deriveCardCharacteristics(attackedCard, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? '')
    const attackedBattle = attackedCard
      && /\bBattle\b/i.test(deriveCardCharacteristics(attackedCard, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? '')
    const attacksYou = event.targetSeatId === definition.controllerSeatId && !event.targetCardId
    const attacksOpponent = Number.isSafeInteger(event.targetSeatId) && event.targetSeatId !== definition.controllerSeatId
      && !event.targetCardId
    if (defender === 'you' && !attacksYou) return false
    if (defender === 'youOrYourPlaneswalker'
      && !(attacksYou || attackedPlaneswalker && event.defenderSeatId === definition.controllerSeatId)) return false
    if (defender === 'opponent' && !attacksOpponent) return false
    // A4E: "attacks one of your opponents or a planeswalker an opponent controls" (Gahiji).
    if (defender === 'opponentOrOpponentPlaneswalker'
      && !(attacksOpponent || attackedPlaneswalker && Number.isSafeInteger(event.defenderSeatId)
        && event.defenderSeatId !== definition.controllerSeatId)) return false
    if (defender === 'battle' && !attackedBattle) return false
  }
  // A4E: "Whenever an opponent attacks you and/or one or more planeswalkers you control" (Cunning Rhetoric).
  if (definition.event.attackedAnyTarget === 'youOrYourPlaneswalkers') {
    const matched = (event.attackedTargets ?? []).some((target) => {
      if (target.defenderSeatId !== definition.controllerSeatId) return false
      if (!target.defenderCardId) return true
      const attackedCard = findBattlefieldCard(seats, target.defenderCardId)?.card
      return Boolean(attackedCard)
        && /\bPlaneswalker\b/i.test(deriveCardCharacteristics(attackedCard, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? '')
    })
    if (!matched) return false
  }
  // A8N: "Whenever one or more <creatures> you control attack one or more players" (Zurzoth, Chaos Rider).
  if (definition.event.attackedAnyTarget === 'anyPlayer') {
    const filterWhere = definition.event.attackers?.where
    const hasPlayerAttack = (turnState.attackers ?? []).some((attack) => {
      if (typeof attack.defenderCardId === 'string' || !Number.isSafeInteger(attack.defenderSeatId)) return false
      const attacker = findBattlefieldCard(seats, attack.cardId)
      if (!attacker) return false
      if (!filterWhere) return true
      return matchesObject({ seats, turnState, stackObject: { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId }, bindings: {} },
        attacker.card, attacker.seat, filterWhere)
    })
    if (!hasPlayerAttack) return false
  }
  // RV40: "attacks a player alone" excludes attacking a planeswalker or battle alone.
  if (definition.event.attackingPlayerOnly === true && typeof event.defenderCardId === 'string') return false
  if (definition.event.firstAttackerDeclared === true && event.attackIndex !== 0) return false
  if (Number.isSafeInteger(definition.event.eventAttackCountAtLeast)
    && (!Number.isSafeInteger(event.attackCount)
      || event.attackCount < definition.event.eventAttackCountAtLeast)) return false
  if (definition.event.otherCardColorless === true) {
    const other = findBattlefieldCard(seats, event.otherCardId)
    const characteristics = other
      ? deriveCardCharacteristics(other.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!other || !isCreature(other.card, characteristics)
      || characteristics.colors.length > 0) return false
  }
  if (definition.event.otherCardSubtype !== undefined) {
    const other = findBattlefieldCard(seats, event.otherCardId)
    const characteristics = other
      ? deriveCardCharacteristics(other.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (!other || !isCreature(other.card, characteristics)
      || !hasCreatureSubtype(other.card, definition.event.otherCardSubtype, characteristics)) return false
  }
  if (definition.requires.attackerCardEvent === true
    && event.cardId !== event.attackerCardId) return false
  // TT2: "whenever this creature crews a Vehicle": among the creatures that crewed it.
  if (definition.event.crewIncludesSource === true
    && !(event.crewCardIds ?? []).includes(definition.sourceCardId)) return false
  // O22: "whenever this creature saddles a Mount": among the creatures that saddled it.
  if (definition.event.saddleIncludesSource === true
    && !(event.saddledByCardIds ?? []).includes(definition.sourceCardId)) return false
  if (definition.event.wasAttacking === true) {
    const wasAtt = event.wasAttacking === true
      || (turnState.attackers ?? turnState.combat?.attackers ?? []).some((a) => (typeof a === 'object' ? a.cardId : a) === event.cardId)
      || (turnState.attackedCreatureEntriesThisTurn ?? []).some((e) => e?.cardId === event.cardId)
    if (!wasAtt) return false
  }
  if (definition.event.allNonWallCreaturesAttack === true) {
    const ctrlSeat = seats.find((s) => s.id === definition.controllerSeatId)
    const attackerIds = new Set(Array.isArray(event.attackerCardIds) ? event.attackerCardIds : [])
    if (!ctrlSeat || attackerIds.size === 0) return false
    const nonWalls = (ctrlSeat.battlefieldCards ?? []).filter((p) => {
      const chars = deriveCardCharacteristics(p, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(p, chars)) return false
      const tl = String(chars?.typeLine ?? p.type_line ?? '')
      return !/\bWall\b/i.test(tl)
    })
    if (nonWalls.length === 0 || !nonWalls.every((p) => attackerIds.has(p.id))) return false
  }
  if (definition.event.legendaryAttacker === true) {
    const att = findBattlefieldCard(seats, event.cardId)
    const chars = att ? deriveCardCharacteristics(att.card, turnState.continuousEffects ?? [], seats, turnState) : null
    if (!att || !/\bLegendary\b/i.test(String(chars?.typeLine ?? att.card.type_line ?? ''))) return false
  }
  // P6.4D: trigger event filters.
  if (typeof definition.event.p64dAttackerSubtypeBatch === 'string') {
    const subtype = definition.event.p64dAttackerSubtypeBatch
    const matchingIds = (Array.isArray(event.attackerCardIds) ? event.attackerCardIds : []).filter((id) => {
      const found = findBattlefieldCard(seats, id)
      if (!found) return false
      const ch = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
      return hasCreatureSubtype(found.card, subtype, ch)
    })
    if (matchingIds.length === 0) return false
    event.p64dAttackerBatchCount = matchingIds.length
  }
  if (definition.event.p64dSelfAndAnotherDifferentPlayers === true) {
    const attacks = turnState?.attackers ?? turnState?.combat?.attackers ?? []
    const selfAtk = attacks.find((a) => a.cardId === definition.sourceCardId && !a.defenderCardId)
    if (!selfAtk || !Number.isSafeInteger(selfAtk.defenderSeatId)) return false
    const otherDiff = attacks.some((a) => a.cardId !== definition.sourceCardId && !a.defenderCardId
      && Number.isSafeInteger(a.defenderSeatId) && a.defenderSeatId !== selfAtk.defenderSeatId)
    if (!otherDiff) return false
  }
  if (definition.event.youAttackPlayerOncePerDefender === true) {
    if (!Number.isSafeInteger(event.defenderSeatId) || event.defenderCardId) return false
    const firstForDef = events.find((e) => e?.type === 'creature-attacks' && e.seatId === event.seatId && e.defenderSeatId === event.defenderSeatId && !e.defenderCardId)
    if (firstForDef !== event) return false
  }
  if (definition.event.p64dDefendingAnotherOpponent === true) {
    if (!Number.isSafeInteger(event.defenderSeatId) || event.defenderSeatId === definition.controllerSeatId || event.defenderSeatId === event.seatId) return false
  }
  if (definition.event.p64dDefendingYourOpponentMoreLife === true) {
    if (!Number.isSafeInteger(event.defenderSeatId) || event.defenderSeatId === definition.controllerSeatId) return false
    const defSeat = seats.find((s) => s.id === event.defenderSeatId && s.resumeToken && !s.isEliminated)
    if (!defSeat) return false
    const hasLowerOpp = seats.some((o) => o.id !== definition.controllerSeatId && o.id !== defSeat.id
      && o.resumeToken && !o.isEliminated && (defSeat.lifeTotal ?? 0) > (o.lifeTotal ?? 0))
    if (!hasLowerOpp) return false
  }
  if (definition.event.p64dAttackingYourOpponentOrPw === true) {
    if (!Number.isSafeInteger(event.defenderSeatId) || event.defenderSeatId === definition.controllerSeatId) return false
    if (typeof event.targetCardId === 'string') {
      const tPerm = findBattlefieldCard(seats, event.targetCardId)
      const tCh = tPerm ? deriveCardCharacteristics(tPerm.card, turnState.continuousEffects ?? [], seats, turnState) : null
      if (!tPerm || !/\bPlaneswalker\b/i.test(tCh?.typeLine ?? tPerm.card.type_line ?? '')) return false
    }
  }
  if (definition.event.p64dAttacksPlayerAlone === true) {
    if (event.defenderCardId || !Number.isSafeInteger(event.defenderSeatId)) return false
    const allAttacks = turnState?.attackers ?? turnState?.combat?.attackers ?? []
    const attackingPlayer = allAttacks.filter((a) => !a.defenderCardId && a.defenderSeatId === event.defenderSeatId)
    if (attackingPlayer.length !== 1 || attackingPlayer[0]?.cardId !== event.cardId) return false
  }
  if (Number.isSafeInteger(definition.event.p64dAttackingYourOpponentMinBlockers)) {
    if (!Number.isSafeInteger(event.defenderSeatId) || event.defenderSeatId === definition.controllerSeatId) return false
    const bCount = Number.isSafeInteger(event.blockerCount) ? event.blockerCount : (Array.isArray(event.blockerCardIds) ? event.blockerCardIds.length : 0)
    if (bCount < definition.event.p64dAttackingYourOpponentMinBlockers) return false
  }
  if (typeof definition.event.p64dOneTargetSubtype === 'string') {
    const subtype = definition.event.p64dOneTargetSubtype
    const hasMatch = (Array.isArray(event.attackerCardIds) ? event.attackerCardIds : []).some((id) => {
      const found = findBattlefieldCard(seats, id)
      if (!found) return false
      const ch = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
      return hasCreatureSubtype(found.card, subtype, ch)
    })
    if (!hasMatch) return false
  }
  if (definition.event.p64dForcedAttacker === true) {
    const att = findBattlefieldCard(seats, event.sourceCardId)
    const exits = att?.card?.battlefieldExits ?? 0
    if (!wasCreatureForcedToAttackThisCombat(turnState, event.sourceCardId, exits)) return false
  }
  if (definition.event.p64dDefendingYouAnotherOppUnattacked === true) {
    if (event.defenderSeatId !== definition.controllerSeatId) return false
    const attackedSeats = new Set((turnState?.attackers ?? turnState?.combat?.attackers ?? [])
      .filter((a) => !a.defenderCardId).map((a) => a.defenderSeatId))
    const hasUnattackedOpp = seats.some((o) => o.id !== event.seatId && o.id !== definition.controllerSeatId
      && o.resumeToken && !o.isEliminated && !attackedSeats.has(o.id))
    if (!hasUnattackedOpp) return false
  }
  if (definition.event.p64eOpponentAttacked === true || definition.p64eOpponentAttacked === true) {
    const defSeatId = event.defenderSeatId ?? event.targetSeatId
    if (!Number.isSafeInteger(defSeatId) || defSeatId === definition.controllerSeatId) return false
  }
  if (definition.event.p65dThreeOrMoreFlyingAttackers === true || definition.p65dThreeOrMoreFlyingAttackers === true) {
    const atkIds = Array.isArray(event.attackerCardIds) ? event.attackerCardIds : (turnState.attackers ?? []).map((a) => a.cardId)
    let flyingCount = 0
    for (const cid of atkIds) {
      const entry = findBattlefieldCard(seats, cid)
      if (!entry || entry.seat.id !== definition.controllerSeatId) continue
      const ch = deriveCardCharacteristics(entry.card, turnState.continuousEffects ?? [], seats, turnState)
      if (isCreature(entry.card, ch) && (ch?.keywords ?? []).some((k) => String(k).toLowerCase() === 'flying')) {
        flyingCount += 1
      }
    }
    if (flyingCount < 3) return false
  }
  // TT6: "becomes tapped, if it isn't being declared as an attacker".
  if (definition.event.notDeclaredAsAttacker === true && event.declaredAsAttacker === true) return false
  if (definition.event.eventAttacksController === true) {
    const attackedPermanent = findBattlefieldCard(seats, event.targetCardId)
    if (event.defenderSeatId !== definition.controllerSeatId
      && event.targetSeatId !== definition.controllerSeatId
      && attackedPermanent?.seat.id !== definition.controllerSeatId) return false
  }
  if (definition.requires.eventDefenderControlsMoreLands === true) {
    const attackingSeat = seats.find((item) => item.id === event.seatId && !item.isEliminated)
    const defendingSeat = seats.find((item) =>
      item.id === event.defenderSeatId && !item.isEliminated)
    const countLands = (seat) => (seat?.battlefieldCards ?? []).filter((card) =>
      /\bLand\b/i.test(deriveCardCharacteristics(
        card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine)).length
    if (!attackingSeat || !defendingSeat
      || countLands(defendingSeat) <= countLands(attackingSeat)) return false
  }
  return true
}
