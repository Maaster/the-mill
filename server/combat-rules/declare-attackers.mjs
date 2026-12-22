import { getImmortalObligationSeatId, isBlockedByFightOrFlight } from '../engine/domains/zone-statics-and-locks.mjs'
import { getPerCounterAttackTax } from '../engine/domains/mana-rules.mjs'
import { getWhipgrassClericTax } from '../engine/domains/zone-and-target-rules.mjs'
import { isPeaceTalksBlockingAttack } from '../engine/domains/ability-grants-and-emblems.mjs'
import { getLandRulesDefinition, hasLostAllAbilities, withDerivationCache } from '../rules-characteristics.mjs'
import { cardMatchesBandsWithOther, parseBandsWithOtherRestrictions } from '../engine/domains/tokens-and-counters.mjs'
import { noteAttacked } from '../../shared/attacked-key.ts'
import { extraLifeAttackTaxFromPlayerEffects } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { matchesObject } from '../engine/filters.mjs'
import {
  aloneRestrictionError,
  applicableAttackTaxes,
  attackSacrificeChoices,
  creatureCombatPayment,
  defenderAllowsAttack,
} from './restrictions-and-costs.mjs'
import {
  attackDeclarationRestrictionError,
  attackingDoesntTapCreature,
  canAttackWithDefenderAgainst,
  canIgnoreSummoningSicknessForAttack,
  extraAttackTaxesFromPlayerEffects,
  recordAttackerTargetThisTurn,
  recordSeatAttackedSeatThisTurn,
} from '../engine/combat-restrictions.mjs'
import {
  getActiveTauntTargetSeats,
  getAngelicArbiterAttackError,
  getIslandSanctuaryAttackError,
  getOkkAttackError,
  hasViashinoBeyAttacking,
  needsFloodtideSerpentReturnCost,
} from '../engine/domains/combat-and-damage-shields.mjs'
import { getActiveCombatAttackerFilter, isChaosDragonAttackForbidden } from '../engine/domains/combat-statics.mjs'
import {
  attackerChooserOverrideSeatId,
  extraCombatAttackError,
  oracleEnVecAttackError,
  recordCreatureAttackThisTurn,
} from '../engine/domains/combat-runtime.mjs'
import { moveCardToHand } from '../table/card-movement.mjs'
import {
  cardHasRule,
  doesBattlefieldProhibitLifePaymentForCosts,
  getCardEquipAbility,
  getCardRuleDefinition,
  getPlayerStatics,
} from '../card-rules.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import { deriveCardCharacteristics, markSeatLostLifeThisTurn } from '../rules-engine.mjs'
import { sacrificePermanentForRules } from '../rules-state.mjs'
import { getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { getManaPayment, spendManaPayment } from '../rules-mana.mjs'
import {
  CAN_ATTACK_WITH_DEFENDER,
  findBattlefieldCard,
  getAttackers,
  getCharacteristics,
  getGoadingSeatIds,
  getPower,
  hasKeyword,
  isCreatureWithEffects,
} from './shared.mjs'

export function declareAttacker(
  seats,
  turnState,
  actorSeatId,
  cardId,
  defenderSeatId,
  enlistedCardId,
  bandWithCardId,
  defenderCardId,
  attackTaxPayments,
  exert,
) {
  const check = withDerivationCache(seats, turnState, () =>
    validateDeclareAttackerReadOnly(
      seats,
      turnState,
      actorSeatId,
      cardId,
      defenderSeatId,
      enlistedCardId,
      bandWithCardId,
      defenderCardId,
      attackTaxPayments,
      exert,
    ))
  if (!check.ok) return check
  const {
    effectiveActorSeatId,
    attacker,
    attackers,
    isDefendingBattle,
    floodtideReturnEnchantment,
    reservedMana,
    payments,
    lifeAttackTax,
    combatTapHelper,
    taxPayment,
    attackSacrifices,
    enlistedCreature,
    enlistedPower,
    bandMembers,
    bandId,
  } = check
  if (floodtideReturnEnchantment) {
    const ownerSeatId = Number.isSafeInteger(floodtideReturnEnchantment.ownerSeatId)
      ? floodtideReturnEnchantment.ownerSeatId
      : attacker.seat.id
    const bounced = moveCardToHand(seats, { id: floodtideReturnEnchantment.id, targetSeatId: ownerSeatId })
    if (!bounced.ok) return { ok: false, error: bounced.error }
  }
  if (taxPayment) spendManaPayment(attacker.seat, taxPayment)
  if (Object.values(reservedMana).some((v) => v > 0)) {
    spendManaPayment(attacker.seat, reservedMana)
  }
  const attackEvents = []
  const annexLifePaid = payments
    .filter((payment) => payment.kind === 'life')
    .reduce((total, payment) => total + payment.amount, 0)
  const totalLifePaid = annexLifePaid + (lifeAttackTax > 0 ? lifeAttackTax : 0)
  if (totalLifePaid > 0) {
    attacker.seat.lifeTotal -= totalLifePaid
    markSeatLostLifeThisTurn(turnState, attacker.seat.id, seats, totalLifePaid)
    attackEvents.push(
      { type: 'life-changed', seatId: attacker.seat.id, delta: -totalLifePaid },
      { type: 'life-lost', seatId: attacker.seat.id, amount: totalLifePaid, sourceCardId: cardId, reason: 'attack-tax' },
      { type: 'life-paid', seatId: attacker.seat.id, amount: totalLifePaid },
    )
  }
  if (combatTapHelper) {
    combatTapHelper.card.rotation = 90
  }
  for (const sacrificeId of attackSacrifices.cardIds) {
    const sacrificed = sacrificePermanentForRules(seats, turnState, sacrificeId)
    if (sacrificed?.event) attackEvents.push(sacrificed.event)
  }
  if (exert === true) attacker.card.exertedTurnNumber = turnState.turnNumber
  if (exert === true) attacker.card.doesNotUntapNextTurn = true
  if (enlistedCreature) {
    enlistedCreature.card.rotation = 90
    attacker.card.enlistPowerBonus = (attacker.card.enlistPowerBonus ?? 0) + enlistedPower
  }
  for (const member of bandMembers) member.bandId = bandId
  turnState.attackers = attackers
  attackers.push({
    cardId,
    defenderSeatId,
    ...(defenderCardId ? { defenderCardId } : {}),
    ...(bandId ? { bandId } : {}),
    ...(exert === true ? { exerted: true } : {}),
    ...(enlistedCreature ? { enlistedCardId: enlistedCreature.card.id } : {}),
  })
  noteAttacked(turnState, attacker.card)
  recordCreatureAttackThisTurn(turnState, cardId)
  if (isDefendingBattle) attacker.card.attackedBattleTurnNumber = turnState.turnNumber
  const attackedCreatureEntries = turnState.attackedCreatureEntriesThisTurn ??= []
  if (isCreatureWithEffects(attacker.card, seats, turnState)
    && !attackedCreatureEntries.some((entry) => entry.cardId === cardId)) {
    attackedCreatureEntries.push({ cardId, seatId: effectiveActorSeatId })
  }
  attacker.card.hallsMistAttackedThisTurn = true
  if (defenderCardId === undefined) recordAttackerTargetThisTurn(turnState, cardId, defenderSeatId, attacker.card.battlefieldExits ?? 0)
  recordSeatAttackedSeatThisTurn(seats, turnState, effectiveActorSeatId, defenderSeatId)
  if (!hasKeyword(attacker.card, 'Vigilance', seats, turnState) && !attackingDoesntTapCreature(seats, turnState, effectiveActorSeatId)) attacker.card.rotation = 90
  delete turnState.attackerCorrectionRequired
  return attackEvents.length ? { ok: true, events: attackEvents } : { ok: true }
}

function validateDeclareAttackerReadOnly(
  seats,
  turnState,
  actorSeatId,
  cardId,
  defenderSeatId,
  enlistedCardId,
  bandWithCardId,
  defenderCardId,
  attackTaxPayments,
  exert,
) {
  if (!turnState.rulesEnabled || turnState.step !== 'declareAttackers') {
    return { ok: false, error: 'Attackers can only be declared during the declare attackers step.' }
  }
  if (attackTaxPayments !== undefined
    && (!attackTaxPayments || typeof attackTaxPayments !== 'object'
      || Array.isArray(attackTaxPayments))) {
    return { ok: false, error: 'Choose a valid attack-tax payment for each restricting permanent.' }
  }
  if (turnState.attackersFinalized) return { ok: false, error: 'Attackers have already been finalized for this step.' }
  const attackerChooserOverride = attackerChooserOverrideSeatId(turnState)
  const effectiveActorSeatId = attackerChooserOverride === actorSeatId ? turnState.activeSeatId : actorSeatId
  if (attackerChooserOverride !== actorSeatId
    && (turnState.prioritySeatId !== actorSeatId || (turnState.passedPrioritySeatIds ?? []).length > 0)) {
    return { ok: false, error: 'Attackers must be declared before the active player passes priority.' }
  }
  const attacker = findBattlefieldCard(seats, cardId)
  const defender = seats.find((seat) => seat.id === defenderSeatId)
  const defendingPermanent = defenderCardId
    ? findBattlefieldCard(seats, defenderCardId)
    : null
  const defendingPermanentTypeLine = defendingPermanent
    ? getCharacteristics(defendingPermanent.card, seats, turnState).typeLine
    : ''
  const isDefendingBattle = /\bBattle\b/i.test(defendingPermanentTypeLine)
  if (!attacker || attacker.seat.id !== effectiveActorSeatId) return { ok: false, error: 'Choose a creature on your battlefield.' }
  if (attacker.seat.isEliminated) return { ok: false, error: 'Eliminated players cannot declare attackers.' }
  if (!defender || defender.id === effectiveActorSeatId || !defender.resumeToken || defender.isEliminated) {
    return { ok: false, error: 'Choose an opposing player who has joined the table.' }
  }
  const angelicArbiterAttackErr = getAngelicArbiterAttackError(seats, turnState, effectiveActorSeatId, cardHasRule, hasLostAllAbilities)
  if (angelicArbiterAttackErr) return { ok: false, error: angelicArbiterAttackErr }
  const extraCombatErr = extraCombatAttackError(turnState, cardId, defenderSeatId)
  if (extraCombatErr) return { ok: false, error: extraCombatErr }
  // P6.4D (Bumi, Unleashed): extra combat phase restricted to matching creatures (e.g. only land creatures).
  const activeCombatFilter = getActiveCombatAttackerFilter(turnState)
  if (activeCombatFilter && !matchesObject({ seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: effectiveActorSeatId } },
    attacker.card, attacker.seat, activeCombatFilter)) {
    return { ok: false, error: `${attacker.card.name} cannot attack during this restricted combat phase.` }
  }
  // P6.4D (Chaos Dragon): cannot attack highest-rolling opponent(s) or planeswalkers they control this combat.
  if (isChaosDragonAttackForbidden(turnState, attacker.card, defenderSeatId)
    && (!defendingPermanent || !isDefendingBattle)) {
    return { ok: false, error: `${attacker.card.name} cannot attack that player or planeswalkers they control this combat.` }
  }
  const oracleEnVecErr = oracleEnVecAttackError(turnState, effectiveActorSeatId, attacker.card)
  if (oracleEnVecErr) return { ok: false, error: oracleEnVecErr }
  // P6.5E (Fight or Flight): only creatures in the chosen pile can attack this turn.
  if (isBlockedByFightOrFlight(turnState, effectiveActorSeatId, attacker.card.id)) {
    return { ok: false, error: `${attacker.card.name} cannot attack this turn because it is not in the chosen Fight or Flight pile.` }
  }
  // P6.5E (Immortal Obligation): while it has a duty counter, it can't attack obligor or a permanent they control.
  const obligorSeatId = getImmortalObligationSeatId(attacker.card)
  if (Number.isSafeInteger(obligorSeatId) && (defenderSeatId === obligorSeatId || defendingPermanent?.seat?.id === obligorSeatId)) {
    return { ok: false, error: `${attacker.card.name} cannot attack that player or a permanent they control while it has a duty counter.` }
  }
  const activeGoaders = getGoadingSeatIds(attacker.card, seats, turnState)
  const opponentsOtherThanGoaders = seats.filter((seat) =>
    seat.id !== effectiveActorSeatId && seat.resumeToken && !seat.isEliminated
    && !activeGoaders.includes(seat.id))
  const defendingSeatId = defenderCardId ? defenderSeatId : defender.id
  if (activeGoaders.length > 0 && opponentsOtherThanGoaders.length > 0
    && activeGoaders.includes(defendingSeatId)) {
    return { ok: false, error: 'A goaded creature must attack a player other than its goader if able.' }
  }
  if (defenderCardId !== undefined
    && (!defendingPermanent
      || (isDefendingBattle
        ? defendingPermanent.card.battleProtectorSeatId !== defenderSeatId
          || defenderSeatId === effectiveActorSeatId
        : defendingPermanent.seat.id !== defenderSeatId
          || !/\bPlaneswalker\b/i.test(defendingPermanentTypeLine)))) {
    return { ok: false, error: 'Choose a planeswalker or a Battle protected by the defending player.' }
  }
  if (defendingPermanent && cardHasRule(defendingPermanent.card, 'cantBeAttackedWhileAttached') === true
    && defendingPermanent.card.attachedToCardId
    && seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
      permanent.id === defendingPermanent.card.attachedToCardId))) {
    return { ok: false, error: `${defendingPermanent.card.name} cannot be attacked while attached to a creature.` }
  }
  if (!isCreatureWithEffects(attacker.card, seats, turnState)) return { ok: false, error: 'Only creatures can attack.' }
  if (isPeaceTalksBlockingAttack(turnState)) {
    return { ok: false, error: 'Creatures cannot attack while Peace Talks is in effect.' }
  }
  if (getCharacteristics(attacker.card, seats, turnState).cantAttack === true
    || hasKeyword(attacker.card, "Can't attack", seats, turnState)) {
    return { ok: false, error: 'This creature cannot attack.' }
  }
  // SC6 (EK2 implemented the same): "can't attack unless defending player controls an Island" (508.1c).
  // SC7: "can't attack you [or planeswalkers you control]".
  const attackerCharacteristics = getCharacteristics(attacker.card, seats, turnState)
  const islandSanctuaryErr = getIslandSanctuaryAttackError(turnState, attackerCharacteristics, defenderSeatId, defenderCardId)
  if (islandSanctuaryErr) return { ok: false, error: islandSanctuaryErr }
  let floodtideReturnEnchantment = null
  if (needsFloodtideSerpentReturnCost(seats, turnState, attacker.card, cardHasRule, hasLostAllAbilities)) {
    const returnEnchId = attackTaxPayments?.returnEnchantmentCardId
    const ench = typeof returnEnchId === 'string'
      ? (attacker.seat.battlefieldCards ?? []).find((p) => p.id === returnEnchId
        && /\bEnchantment\b/i.test(getCharacteristics(p, seats, turnState).typeLine))
      : null
    if (!ench) {
      return { ok: false, error: `${attacker.card.name} can't attack unless you return an enchantment you control to its owner's hand.` }
    }
    floodtideReturnEnchantment = ench
  }
  if (!defenderAllowsAttack(seats, turnState, attackerCharacteristics, defenderSeatId, defendingPermanent?.card ?? null)) {
    const needsDefenderPermanent = !defenderAllowsAttack(seats, turnState,
      { attackRequiresDefenderControls: attackerCharacteristics.attackRequiresDefenderControls }, defenderSeatId)
    return { ok: false, error: needsDefenderPermanent
      ? 'This creature cannot attack that player: it can attack only if the defending player controls the permanent it needs.'
      : 'This creature cannot attack that player or permanent.' }
  }
  if (typeof attacker.card.prohibitAttackAndBlockWhileSourceCardId === 'string') {
    return { ok: false, error: 'This creature cannot attack or block while its captor remains on the battlefield.' }
  }
  // A12: "can't attack during its controller's next turn" (the next turn of the player who controlled it then; ends with that turn).
  const nextTurnRestriction = attacker.card.cantAttackDuringControllerNextTurn
  if (attacker.card.cantAttackTurnNumber === turnState.turnNumber
    || attacker.card.cantAttackBlockUntilNextTurn
    || nextTurnRestriction && nextTurnRestriction.controllerSeatId === effectiveActorSeatId && turnState.turnNumber > nextTurnRestriction.createdTurnNumber
      && (nextTurnRestriction.exits ?? 0) === (attacker.card.battlefieldExits ?? 0)) {
    return { ok: false, error: 'This creature cannot attack this turn.' }
  }
  if ((attacker.card.cantAttackBlockWhileSourceTappedCardIds ?? []).some((sourceCardId) =>
    findBattlefieldCard(seats, sourceCardId)?.card.rotation === 90)) {
    return { ok: false, error: 'This creature cannot attack while the restricting source remains tapped.' }
  }
  const cantAttackControllerEquipment = seats.flatMap((seat) => seat.battlefieldCards ?? [])
    .find((candidate) => candidate.attachedToCardId === attacker.card.id
      && candidate.attachedCantAttackController === true)
  if (cantAttackControllerEquipment) {
    const equipmentControllerSeatId = cantAttackControllerEquipment.controllerSeatId
      ?? seats.find((seat) => seat.battlefieldCards?.some((candidate) =>
        candidate.id === cantAttackControllerEquipment.id))?.id
    if (equipmentControllerSeatId === defendingSeatId) {
      return { ok: false, error: 'This creature cannot attack the controller of its attached Equipment.' }
    }
  }
  if (attacker.seat.battlefieldCards.some((permanent) =>
    landHasRule(getLandRulesDefinition(permanent), 'prohibitsControllerCreaturesAttacking'))) {
    return { ok: false, error: 'Creatures you control cannot attack.' }
  }
  const canAttackWithDefender = seats.some((seat) =>
    (seat.battlefieldCards ?? []).some((equipment) =>
      equipment.attachedToCardId === attacker.card.id
      && (getCardRuleDefinition(equipment)?.attachmentProfile?.canAttackWithDefender === true
        || getCardEquipAbility(equipment)?.attached.canAttackWithDefender === true)))
  if (hasKeyword(attacker.card, 'Defender', seats, turnState)
    && !canAttackWithDefender && !hasKeyword(attacker.card, CAN_ATTACK_WITH_DEFENDER, seats, turnState)
    && !canAttackWithDefenderAgainst(seats, turnState, attacker, attackerCharacteristics, defenderSeatId, defendingPermanent?.card ?? null)) {
    return { ok: false, error: 'A creature with defender cannot attack.' }
  }
  const hallsOfMistActive = seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
    landHasRule(getLandRulesDefinition(permanent), 'preventsAttackIfAttackedLastTurn')))
  if (hallsOfMistActive
    && attacker.card.hallsMistAttackedLastTurn === true
    && attacker.card.hallsMistAttackedControllerSeatId === effectiveActorSeatId) {
    return { ok: false, error: 'A creature that attacked during your last turn cannot attack this turn.' }
  }
  const attackerPower = getPower(attacker.card, seats, turnState)
  if (attackerPower === null) return { ok: false, error: 'This combat prototype requires creatures to have numeric power.' }
  for (const controller of seats) {
    const bridge = (controller.battlefieldCards ?? []).some((permanent) =>
      getCardRuleDefinition(permanent)?.combatRules?.attackersCannotExceedControllerHandSize === true)
    if (bridge && attackerPower > (controller.handCards ?? []).length) {
      return { ok: false, error: 'A creature with power greater than an Ensnaring Bridge controller’s hand cannot attack.' }
    }
  }
  if ((attacker.card.rotation ?? 0) !== 0) return { ok: false, error: 'A tapped creature cannot attack.' }
  if (attacker.card.enteredTurnNumber === turnState.turnNumber && !hasKeyword(attacker.card, 'Haste', seats, turnState)
    && !canIgnoreSummoningSicknessForAttack(seats, turnState, defenderSeatId, attacker.card)) {
    return { ok: false, error: 'A creature cannot attack the turn it entered unless it has haste.' }
  }
  // SC2: nor the turn its controller gained control of it (302.6).
  if (turnState.controlContinuityTurnNumber === turnState.turnNumber
    && (turnState.cardsEnteredOrChangedControlThisTurn ?? []).includes(attacker.card.id)
    && !hasKeyword(attacker.card, 'Haste', seats, turnState)
    && !canIgnoreSummoningSicknessForAttack(seats, turnState, defenderSeatId, attacker.card)) {
    return { ok: false, error: 'A creature cannot attack the turn you gained control of it unless it has haste.' }
  }
  const attackers = getAttackers(turnState)
  const a9AttackError = attackDeclarationRestrictionError(
    seats, turnState, effectiveActorSeatId, attacker, defender, defendingPermanent, attackerCharacteristics, attackers,
  )
  if (a9AttackError) return { ok: false, error: a9AttackError }
  const crawlspaceController = defender.battlefieldCards?.some((permanent) =>
    getCardRuleDefinition(permanent)?.combatRules?.maximumAttackersTargetingController > 0)
  if (crawlspaceController && defenderCardId === undefined
    && attackers.filter((attack) => attack.defenderSeatId === defenderSeatId
      && attack.defenderCardId === undefined).length >= 2) {
    return { ok: false, error: 'No more than two creatures can attack that player this combat.' }
  }
  if (attackers.some((entry) => entry.cardId === cardId)) return { ok: false, error: 'That creature has already been declared as an attacker.' }
  let bandId
  let bandMembers = []
  if (bandWithCardId !== undefined && bandWithCardId !== null && bandWithCardId !== '') {
    const bandPartner = attackers.find((entry) => entry.cardId === bandWithCardId)
    if (!bandPartner || bandPartner.defenderSeatId !== defenderSeatId
      || bandPartner.defenderCardId !== defenderCardId) {
      return { ok: false, error: 'Choose an existing attacker with the same combat target to band with.' }
    }
    const existingBandId = bandPartner.bandId ?? bandPartner.cardId
    bandMembers = attackers.filter((entry) =>
      entry.bandId === existingBandId || entry.cardId === existingBandId)
    const bandCards = [
      ...bandMembers.map((entry) => findBattlefieldCard(seats, entry.cardId)?.card).filter(Boolean),
      attacker.card,
    ]
    const bandCharPairs = bandCards.map((member) => ({
      card: member,
      derived: deriveCardCharacteristics(member, turnState.continuousEffects ?? [], seats, turnState),
    }))
    const allRestrictions = bandCharPairs.flatMap(({ derived }) => parseBandsWithOtherRestrictions(derived.keywords))
    const hasPlainBanding = bandCharPairs.some(({ card: member }) => hasKeyword(member, 'Banding', seats, turnState))
    const hasRestrictedBanding = allRestrictions.length > 0
    if (hasRestrictedBanding) {
      for (const restriction of allRestrictions) {
        if (bandCharPairs.some(({ card: member, derived }) => !cardMatchesBandsWithOther(member, derived, restriction))) {
          return {
            ok: false,
            error: restriction.kind === 'legendary'
              ? 'A band with Bands with other legendary creatures can include only legendary creatures.'
              : `A band with ${restriction.label} can include only matching creatures.`,
          }
        }
      }
    }
    const nonBandingCount = bandCharPairs.filter(({ card: member, derived }) =>
      !hasKeyword(member, 'Banding', seats, turnState)
      && parseBandsWithOtherRestrictions(derived.keywords).length === 0).length
    if ((!hasPlainBanding && !hasRestrictedBanding) || (hasPlainBanding && !hasRestrictedBanding && nonBandingCount > 1)) {
      return { ok: false, error: 'An attacking band needs one or more creatures with Banding and at most one without.' }
    }
    bandId = existingBandId
  }

  let enlistedCreature
  let enlistedPower
  if (enlistedCardId !== undefined && enlistedCardId !== null && enlistedCardId !== '') {
    if (!hasKeyword(attacker.card, 'Enlist', seats, turnState)) {
      return { ok: false, error: 'Only a creature with Enlist can enlist another creature.' }
    }
    enlistedCreature = findBattlefieldCard(seats, enlistedCardId)
    if (!enlistedCreature || enlistedCreature.seat.id !== effectiveActorSeatId
      || enlistedCreature.card.id === attacker.card.id
      || !isCreatureWithEffects(enlistedCreature.card, seats, turnState)
      || (enlistedCreature.card.rotation ?? 0) !== 0
      || attackers.some((entry) => entry.cardId === enlistedCardId)
      || (enlistedCreature.card.enteredTurnNumber === turnState.turnNumber
        && !hasKeyword(enlistedCreature.card, 'Haste', seats, turnState))) {
      return { ok: false, error: 'Choose an untapped, nonattacking creature you control that can tap.' }
    }
    enlistedPower = getPower(enlistedCreature.card, seats, turnState)
    if (enlistedPower === null) {
      return { ok: false, error: 'Enlist requires the tapped creature to have numeric power.' }
    }
  }
  const playerStatics = getPlayerStatics(seats, turnState, attacker.seat.id)
  const lifePaymentProhibited = Boolean(
    playerStatics.cantLoseLife
    || playerStatics.lifeTotalCantChange
    || doesBattlefieldProhibitLifePaymentForCosts(seats),
  )
  const reservedMana = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  let reservedLife = 0
  const annexes = isDefendingBattle
    ? []
    : (defender.battlefieldCards ?? []).filter((permanent) =>
      getCardRuleDefinition(permanent)?.combatRules?.attackTax)
  const payments = []
  for (const annex of annexes) {
    const tax = getCardRuleDefinition(annex).combatRules.attackTax
    const manaColor = tax.manaColor ?? 'white'
    const lifeAmount = tax.life ?? 2
    const availableColorMana = Math.max(0, (attacker.seat.manaCounters?.[manaColor] ?? 0) - (reservedMana[manaColor] ?? 0))
    const availableLife = lifePaymentProhibited ? 0 : Math.max(0, (attacker.seat.lifeTotal ?? 0) - reservedLife)
    const selected = attackTaxPayments?.[annex.id]
      ?? (availableColorMana > 0 ? 'mana' : 'life')
    if (selected === 'mana' && availableColorMana >= 1) {
      reservedMana[manaColor] = (reservedMana[manaColor] ?? 0) + 1
      payments.push({ kind: 'mana', color: manaColor })
    } else if (selected === 'life' && !lifePaymentProhibited && availableLife >= lifeAmount) {
      reservedLife += lifeAmount
      payments.push({ kind: 'life', amount: lifeAmount })
    } else {
      return { ok: false, error: `Pay ${manaColor} or ${lifeAmount} life for ${annex.name} before attacking that player or planeswalker.` }
    }
  }
  const attackTaxes = [
    ...isDefendingBattle ? [] : applicableAttackTaxes(seats, turnState,
      getPlayerStatics(seats, turnState, defender.id).attackTaxes
        .filter((tax) => tax.controllerSeatId === defender.id
          && (defenderCardId === undefined ? tax.attacking !== 'planeswalkers' : tax.attacking !== 'player')), attacker),
    ...extraAttackTaxesFromPlayerEffects(turnState, defender.id, defenderCardId !== undefined, defenderCardId !== undefined && !isDefendingBattle),
  ]
  const ownAttackCost = creatureCombatPayment(seats, turnState, getCharacteristics(attacker.card, seats, turnState), 'attack')
  const perCounterTax = isDefendingBattle ? 0
    : getPerCounterAttackTax(seats, turnState, attacker.card, defender.id, defenderCardId, cardHasRule, hasLostAllAbilities,
      (c) => getPermanentCounterTypes(c).reduce((sum, type) => sum + Math.max(0, getCounterAmount(c, type)), 0))
  const whipgrassTax = getWhipgrassClericTax(seats, turnState, attacker.card, (c) => getCharacteristics(c, seats, turnState))
  const attackTax = attackTaxes.reduce((total, tax) => total + tax.amount, 0) + ownAttackCost + perCounterTax + whipgrassTax
  const seatAfterReservedMana = Object.values(reservedMana).some((v) => v > 0)
    ? {
      ...attacker.seat,
      manaCounters: Object.fromEntries(Object.entries(attacker.seat.manaCounters ?? {}).map(([c, amt]) => [
        c,
        Math.max(0, (Number.isSafeInteger(amt) ? amt : 0) - (reservedMana[c] ?? 0)),
      ])),
      ...(attacker.seat.snowManaCounters ? {
        snowManaCounters: Object.fromEntries(Object.entries(attacker.seat.snowManaCounters).map(([c, amt]) => [
          c,
          Math.min(
            Math.max(0, (Number.isSafeInteger(attacker.seat.manaCounters?.[c]) ? attacker.seat.manaCounters[c] : 0) - (reservedMana[c] ?? 0)),
            Number.isSafeInteger(amt) ? amt : 0,
          ),
        ])),
      } : {}),
    }
    : attacker.seat
  const taxPayment = attackTax > 0 ? getManaPayment(seatAfterReservedMana, { generic: attackTax }, null, false, false, seats) : null
  if (attackTax > 0 && !taxPayment) {
    const names = [...attackTaxes.filter((tax) => tax.amount > 0).map((tax) => tax.name), ...(ownAttackCost > 0 ? [attacker.card.name] : []), ...(perCounterTax > 0 ? ['counters attack tax'] : [])]
    return { ok: false, error: `Pay {${attackTax}} (${names.join(', ')}) from your mana pool before attacking with this creature.` }
  }
  let combatTapHelper = null
  if (cardHasRule(attacker.card, 'combatCostTapUntappedCreature', seats, turnState) === true
    && !hasLostAllAbilities(attacker.card, seats, turnState)) {
    const helperId = attackTaxPayments?.[cardId]?.tapCreatureCardId
    const declaredIds = new Set([...getAttackers(turnState).map((a) => a.cardId), cardId])
    const helperFound = typeof helperId === 'string' && !declaredIds.has(helperId) ? findBattlefieldCard(seats, helperId) : null
    if (!helperFound || helperFound.seat.id !== attacker.seat.id || (helperFound.card.rotation ?? 0) !== 0
      || !isCreatureWithEffects(helperFound.card, seats, turnState)) {
      return { ok: false, error: 'Tap an untapped creature you control not declared as an attacker to attack with this creature.' }
    }
    combatTapHelper = helperFound
  }
  const attackSacrifices = attackSacrificeChoices(seats, turnState, getCharacteristics(attacker.card, seats, turnState), attacker,
    attackTaxPayments?.[cardId]?.sacrificeCardIds)
  if (attackSacrifices.error) {
    return { ok: false, error: attackSacrifices.error,
      attackSacrificeChoice: { options: attackSacrifices.options, chosenCardIds: attackSacrifices.chosenCardIds } }
  }
  if (exert !== undefined && exert !== null && exert !== false) {
    const exertOption = getCharacteristics(attacker.card, seats, turnState).mayExertAsAttacks
    if (exert !== true || !exertOption) return { ok: false, error: 'This creature can\'t be exerted as it attacks.' }
    if (exertOption === 'ifNotExertedThisTurn' && attacker.card.exertedTurnNumber === turnState.turnNumber) {
      return { ok: false, error: 'This creature has already been exerted this turn.' }
    }
  }
  const lifeAttackTax = isDefendingBattle ? 0
    : extraLifeAttackTaxFromPlayerEffects(turnState, defender.id, defenderCardId !== undefined, defenderCardId !== undefined && !isDefendingBattle)
  if (lifeAttackTax > 0) {
    const canPayLife = !lifePaymentProhibited
      && ((attacker.seat.lifeTotal ?? 0) - reservedLife) >= lifeAttackTax
    if (!canPayLife) {
      return { ok: false, error: `Pay ${lifeAttackTax} life to attack with this creature.` }
    }
  }
  return {
    ok: true,
    effectiveActorSeatId,
    attacker,
    attackers,
    isDefendingBattle,
    floodtideReturnEnchantment,
    reservedMana,
    payments,
    lifeAttackTax,
    combatTapHelper,
    taxPayment,
    attackSacrifices,
    enlistedCreature,
    enlistedPower,
    bandMembers,
    bandId,
  }
}

// CW2: "can't attack alone" / "can only attack alone" (506.5): an error
// result for the attackers declared, or null.
export function attackAloneError(seats, turnState) {
  const alone = aloneRestrictionError('attack', getAttackers(turnState).map((attack) => attack.cardId), (cardId, keyword) => {
    const found = findBattlefieldCard(seats, cardId)
    return Boolean(found) && hasKeyword(found.card, keyword, seats, turnState)
  })
  if (alone) return { ok: false, error: `${findBattlefieldCard(seats, alone.cardId)?.card.name ?? 'That creature'} ${alone.error}` }
  // P6.5F: Okk ("can't attack unless a creature with greater power also attacks") & Viashino Bey ("if this creature attacks, all creatures you control attack if able").
  const declaredAttackers = getAttackers(turnState)
    .map((a) => {
      const f = findBattlefieldCard(seats, a.cardId)
      return f ? { ...f, chars: getCharacteristics(f.card, seats, turnState) } : null
    })
    .filter(Boolean)
  const okkErr = getOkkAttackError(seats, turnState, declaredAttackers, cardHasRule, hasLostAllAbilities, getCharacteristics)
  if (okkErr) return { ok: false, error: okkErr }
  if (hasViashinoBeyAttacking(seats, turnState, declaredAttackers, cardHasRule, hasLostAllAbilities)) {
    const activeSeat = seats.find((s) => s.id === turnState.activeSeatId)
    const declaredIds = new Set(declaredAttackers.map((a) => a.card.id))
    const opponents = seats.filter((s) => s.id !== activeSeat?.id && s.resumeToken && !s.isEliminated)
    for (const card of activeSeat?.battlefieldCards ?? []) {
      if (declaredIds.has(card.id)) continue
      if (!isCreatureWithEffects(card, seats, turnState)) continue
      for (const opp of opponents) {
        const probeSeats = structuredClone(seats)
        const probeState = { ...structuredClone(turnState), attackersFinalized: false }
        if (declareAttacker(probeSeats, probeState, activeSeat.id, card.id, opp.id).ok === true) {
          return { ok: false, error: `${card.name} must attack this combat because Viashino Bey is attacking.` }
        }
      }
    }
  }
  return null
}

// AR1: "<creature> attacks <player> this turn if able" (508.1d): a creature
// under the requirement that doesn't attack that player must not be able to
// (a declaration against that player, probed on a copy, would fail). A
// creature that can't attack that player has no requirement to attack at all.
// Goad wins over it here, as for Encore. An error result, or null.
export function directedAttackError(seats, turnState) {
  const activeSeat = seats.find((seat) => seat.id === turnState.activeSeatId)
  for (const card of activeSeat?.battlefieldCards ?? []) {
    const requirement = card.mustAttackPlayer
    if (!requirement || requirement.turnNumber !== turnState.turnNumber) continue
    const required = seats.find((seat) => seat.id === requirement.seatId && seat.id !== activeSeat.id
      && seat.resumeToken && !seat.isEliminated)
    if (!required) continue
    const attack = getAttackers(turnState).find((entry) => entry.cardId === card.id)
    if (attack && attack.defenderSeatId === required.id && !attack.defenderCardId) continue
    if (getGoadingSeatIds(card, seats, turnState).length > 0) continue
    const probeSeats = structuredClone(seats)
    const probeState = { ...structuredClone(turnState), attackersFinalized: false,
      attackers: getAttackers(turnState).filter((entry) => entry.cardId !== card.id).map((entry) => ({ ...entry })) }
    // Attacking another player tapped it; it was untapped when declared.
    if (attack) {
      const probeCard = probeSeats.find((seat) => seat.id === activeSeat.id)?.battlefieldCards?.find((item) => item.id === card.id)
      if (probeCard) probeCard.rotation = 0
    }
    if (declareAttacker(probeSeats, probeState, activeSeat.id, card.id, required.id).ok === true) {
      return { ok: false, error: `${card.name} must attack ${required.name ?? 'that player'} this turn if able.` }
    }
  }
  // P6.5F (Taunt): "During target player's next turn, creatures that player controls attack you if able."
  const tauntTargets = getActiveTauntTargetSeats(turnState, activeSeat?.id)
  if (activeSeat && tauntTargets.length > 0) {
    for (const requiredSeatId of tauntTargets) {
      const required = seats.find((seat) => seat.id === requiredSeatId && seat.id !== activeSeat.id && seat.resumeToken && !seat.isEliminated)
      if (!required) continue
      for (const card of activeSeat.battlefieldCards ?? []) {
        if (!isCreatureWithEffects(card, seats, turnState)) continue
        const attack = getAttackers(turnState).find((entry) => entry.cardId === card.id)
        if (attack && attack.defenderSeatId === required.id && !attack.defenderCardId) continue
        if (getGoadingSeatIds(card, seats, turnState).length > 0) continue
        const probeSeats = structuredClone(seats)
        const probeState = { ...structuredClone(turnState), attackersFinalized: false,
          attackers: getAttackers(turnState).filter((entry) => entry.cardId !== card.id).map((entry) => ({ ...entry })) }
        if (attack) {
          const probeCard = probeSeats.find((seat) => seat.id === activeSeat.id)?.battlefieldCards?.find((item) => item.id === card.id)
          if (probeCard) probeCard.rotation = 0
        }
        if (declareAttacker(probeSeats, probeState, activeSeat.id, card.id, required.id).ok === true) {
          return { ok: false, error: `${card.name} must attack ${required.name ?? 'that player'} this turn if able (Taunt).` }
        }
      }
    }
  }
  return null
}
