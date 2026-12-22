import { getUnspentManaLossColor } from '../engine/domains/mana-rules.mjs'
import {
  applyP63eUntapReplacements,
  arePermanentsPreventedFromPhasingIn,
  isPhasedGroupLockedByControlledSource,
} from '../engine/domains/zone-and-target-rules.mjs'
import { isStunCounterRemovalProhibited, recordStartedTurnUntapped } from '../engine/domains/layers-and-text.mjs'
import {
  captureUntappedLandsAtTurnStart,
  isAuraCounterUntapPrevented,
} from '../engine/domains/trigger-and-counter-statics.mjs'
import { getLandRulesDefinition, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { playersKeepUnspentMana } from '../engine/mana-and-layer-rules.mjs'
import { emptyRestrictedManaPools } from '../engine/mana-ability-helpers.mjs'
import { extraUntapRestrictionsFromPlayerEffects } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { canPhaseOut, phaseEvent, phaseInPermanentGroup } from '../rules-state/rules-phasing.mjs'
import { consumePlayerEffects, findPlayerEffects, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { countYurlokUnspentManaLifeLoss } from '../engine/domains/combat-and-damage-shields.mjs'
import { clearDamageMarkedBySource } from '../engine/domains/combat-runtime.mjs'
import { startProcedure } from '../engine/index.mjs'
import { moveCardToHand } from '../table/card-movement.mjs'
import {
  cardHasRule,
  getCardActivatedAbilities,
  getCardSpell,
  getMaximumHandSize,
  getPlayerStatics,
} from '../card-rules.mjs'
import { landHasRule, normalizeActivated } from '../engine/card-definition.mjs'
import { deriveCardCharacteristics } from '../rules-engine.mjs'
import { changeLifeTotalForRules, restoreControlLinkedPermanents } from '../rules-state.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../rules-state/rules-counters.mjs'
import { MANA_COLORS, findBattlefieldCard } from './shared.mjs'

export function clearManaPools(seats, preserveFirebendingMana = false, preserveEndOfTurnMana = false, turnState = undefined) {
  // B29: "Players don't lose unspent mana as steps and phases end" (engine/b29-mana-layers-keywords.mjs).
  if (playersKeepUnspentMana(seats, turnState)) return
  for (const seat of seats) {
    // O4A + P6.3F: "If you would lose unspent mana, that mana becomes (colorless|black|red|...) instead"
    // (Horizon Stone, Kruphix, Omnath Locus of the Void, Ozai, Omnath Locus of All): your own permanents only.
    const preserveColor = getUnspentManaLossColor(seat, hasLostAllAbilities, seats, turnState, cardHasRule)
    const preservesMana = preserveColor !== null
    seat.manaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
    seat.endOfTurnManaCounters ??= Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
    // V9A: "You don't lose unspent <color> mana as steps and phases end" (Omnath, Locus of Mana; Ashling; Leyline Tyrant): your own permanents only,
    // read from their Oracle text as the mana-to-colorless line above is. That color of mana stays in the pool.
    const keptColors = new Set((seat.battlefieldCards ?? []).flatMap((card) => [...String(card.oracle_text ?? card.oracleText ?? '')
      .matchAll(/You don't lose unspent (white|blue|black|red|green) mana as steps and phases end/g)].map((match) => match[1])))
    if (turnState && hasPlayerEffect(turnState, 'keepUnspentRedManaThisTurn', seat.id)) keptColors.add('red')
    const keptMana = Object.fromEntries([...keptColors].map((color) => [color, Math.max(0, Number.isSafeInteger(seat.manaCounters[color]) ? seat.manaCounters[color] : 0)]))
    const unspentMana = MANA_COLORS.reduce((total, color) =>
      total + Math.max(0, Number.isSafeInteger(seat.manaCounters[color]) ? seat.manaCounters[color] : 0), 0)
    for (const color of MANA_COLORS) {
      const currentColorMana = Math.max(0, Number.isSafeInteger(seat.manaCounters[color]) ? seat.manaCounters[color] : 0)
      const persistentMana = !preservesMana && preserveEndOfTurnMana
        ? Math.min(
          Math.max(0, seat.endOfTurnManaCounters[color] ?? 0),
          currentColorMana,
        )
        : 0
      const retainedFirebendingRed = color === 'red' && !preservesMana && preserveFirebendingMana
        && Number.isSafeInteger(seat.firebendingManaCounters?.red)
        ? Math.min(
          Math.max(0, seat.firebendingManaCounters.red),
          Math.max(0, currentColorMana - persistentMana),
        )
        : 0
      seat.manaCounters[color] = retainedFirebendingRed + persistentMana
      seat.endOfTurnManaCounters[color] = persistentMana
      if (color === 'red' && !preservesMana && preserveFirebendingMana) {
        seat.firebendingManaCounters = { red: retainedFirebendingRed }
      }
    }
    const keptTotal = Object.values(keptMana).reduce((total, amount) => total + amount, 0)
    // P6.5F (Yurlok of Scorch Thrash): compute unspent mana actually lost by this player.
    let lostUnspentMana = 0
    if (!preservesMana) {
      const regularAfter = MANA_COLORS.reduce((total, color) =>
        total + Math.max(0, Number.isSafeInteger(seat.manaCounters[color]) ? seat.manaCounters[color] : 0), 0)
      const regularLost = Math.max(0, unspentMana - keptTotal - regularAfter)
      let restrictedBefore = 0
      for (const pool of Object.values(seat.restrictedManaCounters ?? {})) {
        for (const color of MANA_COLORS) restrictedBefore += Math.max(0, Number.isSafeInteger(pool?.[color]) ? pool[color] : 0)
      }
      emptyRestrictedManaPools(seat, { endOfTurnKept: preserveEndOfTurnMana, keptColors })
      let restrictedAfter = 0
      for (const pool of Object.values(seat.restrictedManaCounters ?? {})) {
        for (const color of MANA_COLORS) restrictedAfter += Math.max(0, Number.isSafeInteger(pool?.[color]) ? pool[color] : 0)
      }
      lostUnspentMana = regularLost + Math.max(0, restrictedBefore - restrictedAfter)
    }
    if (preservesMana && unspentMana - keptTotal > 0) seat.manaCounters[preserveColor] += unspentMana - keptTotal
    for (const [color, amount] of Object.entries(keptMana)) seat.manaCounters[color] = amount
    if (preservesMana) {
      for (const restriction of Object.keys(seat.restrictedManaCounters ?? {})) {
        const pool = seat.restrictedManaCounters[restriction]
        const converted = MANA_COLORS.filter((color) => color !== preserveColor)
          .reduce((total, color) => total + Math.max(0,
            Number.isSafeInteger(pool?.[color]) ? pool[color] : 0), 0)
        for (const color of MANA_COLORS) pool[color] = color === preserveColor
          ? Math.max(0, Number.isSafeInteger(pool[color]) ? pool[color] : 0) + converted : 0
      }
    }
    if (lostUnspentMana > 0 && turnState && !seat.isEliminated) {
      const yurloks = countYurlokUnspentManaLifeLoss(seats, turnState, cardHasRule, hasLostAllAbilities)
      if (yurloks > 0) {
        changeLifeTotalForRules(seats, turnState, seat.id, -(lostUnspentMana * yurloks))
      }
    }
    seat.snowManaCounters = Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
    seat.landManaProvenance = []
    if (preservesMana || !preserveEndOfTurnMana) {
      seat.endOfTurnManaCounters = Object.fromEntries(MANA_COLORS.map((color) => [color, 0]))
    }
    if (preservesMana || !preserveFirebendingMana) seat.firebendingManaCounters = { red: 0 }
  }
}

export function clearMarkedDamage(seats, turnState = null) {
  for (const seat of seats) {
    for (const card of seat.battlefieldCards) {
      if (turnState && cardHasRule(card, 'damageNotRemovedInCleanup', seats, turnState) === true) continue
      card.damageMarked = 0
      card.deathtouchDamageMarked = false
      clearDamageMarkedBySource(card)
    }
  }
}

export function beginMaximumHandSizeChoice(seats, turnState) {
  const activeSeat = seats.find((seat) =>
    seat.id === turnState.activeSeatId && seat.resumeToken && !seat.isEliminated)
  const hand = activeSeat?.handCards ?? []
  const maximumHandSize = activeSeat ? getMaximumHandSize(seats, activeSeat.id, turnState) : 7
  if (!activeSeat || hand.length <= maximumHandSize) return false
  // The active player discards down to the maximum hand size.
  const amount = Math.min(100, hand.length - maximumHandSize)
  const started = startProcedure(seats, turnState, { kind: 'cleanupDiscard', controllerSeatId: activeSeat.id,
    label: 'Cleanup step', program: [
      { do: 'chooseObjects', chooser: { seat: activeSeat.id }, min: amount, max: amount, bind: 'discarded',
        from: { cards: { player: { seat: activeSeat.id }, zones: [{ zone: 'hand' }] } },
        prompt: `Discard ${amount} card${amount === 1 ? '' : 's'} down to your maximum hand size.` },
      { op: 'mark', mark: 'cleanupDiscarded', cardsFrom: 'discarded' },
    ] })
  return started.status === 'waiting'
}

// MP1: "you may play that card until your next end step" ends as the
// permission holder's next end step begins; one granted during their own end
// step (or cleanup) lasts until the next turn's.
export function expireEndStepPlayPermissions(seats, turnState) {
  for (const seat of seats) {
    for (const card of seat.exileCards ?? []) {
      const permission = card.landImpulsePermission
      if (permission?.duration !== 'untilYourNextEndStep' || permission.controllerSeatId !== turnState.activeSeatId) continue
      if (permission.grantedAfterEndStep === true && permission.grantedAtTurnNumber === turnState.turnNumber) continue
      delete card.landImpulsePermission
    }
  }
}

// Whether an additional step of the active player is skipped now; "skips their next draw step" is used up by it.
export function skipsExtraStep(seats, turnState, step) {
  const statics = getPlayerStatics(seats, turnState, turnState.activeSeatId)
  if (step === 'upkeep') {
    return Boolean(statics.skipUpkeepStep) || seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
      cardHasRule(permanent, 'skipsUpkeepStepsForAllPlayers') === true))
  }
  if (step !== 'draw') return false
  if (statics.skipDrawStep) return true
  if (!hasPlayerEffect(turnState, 'skipNextDrawStep', turnState.activeSeatId)) return false
  consumePlayerEffects(turnState, 'skipNextDrawStep', turnState.activeSeatId, 1)
  return true
}

export function mayChooseNotToUntap(card) {
  return landHasRule(getLandRulesDefinition(card), 'mayChooseNotToUntap')
    || cardHasRule(card, 'mayChooseNotToUntap') === true
    || getCardSpell(card)?.statics.mayChooseNotToUntap === true
}

export function untapSeat(seats, seat, turnState) {
  if (!seat) return
  const skipUntap = seats.some((controller) => (controller.battlefieldCards ?? []).some((source) =>
    getCardSpell(source)?.statics.skipUntapStep === true))
  // RL3: "Players skip their untap steps" (an imported player static).
  if (skipUntap || getPlayerStatics(seats, turnState, seat.id).skipUntapStep) return
  // MZ5: "You skip your next untap step" (614.10): used up by this one.
  if (consumePlayerEffects(turnState, 'skipNextUntapStep', seat.id, 1).length > 0) return
  // P6.3E: Savor the Moment ("Skip the untap step of that turn.").
  if (findPlayerEffects(turnState, 'skipExtraTurnUntapStep', seat.id).length > 0) return
  // RV45S: "creatures don't untap during target player's next untap step" holds for everybody's creatures.
  const allCreaturesLocked = consumePlayerEffects(turnState, 'allCreaturesDontUntapNextUntapStep', seat.id).length > 0
  const untapEvents = []
  const tappedSourcesAtUntapStart = new Set(seats.flatMap((controller) =>
    (controller.battlefieldCards ?? []).filter((card) => card.rotation === 90)
      .map((card) => card.id)))
  for (const controller of seats) {
    if (controller.id === seat.id) continue
    for (const card of controller.battlefieldCards ?? []) {
      if (allCreaturesLocked && isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))) continue
      const unwindingClock = seats.some((clockController) => clockController.id !== seat.id
        && (clockController.battlefieldCards ?? []).some((source) =>
          cardHasRule(source, 'untapsArtifactsEachOtherUntapStep', seats, turnState) === true))
      if (card.rotation === 90
        && (getCardSpell(card)?.statics.untapDuringEachOtherPlayersUntapStep === true
          // TH2: an imported static ("untap all permanents you control during
          // each other player's untap step", 502.3).
          || deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
            .untapsDuringOtherUntapSteps === true
          || unwindingClock
            && /\bArtifact\b/i.test((card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]))) {
        card.rotation = 0
        untapEvents.push({ type: 'permanent-became-untapped', cardId: card.id,
          seatId: controller.id, ownerSeatId: Number.isSafeInteger(card.ownerSeatId)
            ? card.ownerSeatId : controller.id, name: card.name, typeLine: card.type_line,
          keywords: card.keywords ?? [], duringUntapStep: true })
      }
    }
  }
  const sourceRestrictions = seats.flatMap((controller) => (controller.battlefieldCards ?? []).map((source) => ({ controller, source })))
    .flatMap(({ controller, source }) => {
      const restriction = getCardSpell(source)?.statics.untapRestriction
      // V9A: `controllerOnly`: "you can't untap more than one land during your untap step" (only the source's controller is held back).
      return restriction && (restriction.whileSourceUntapped !== true || source.rotation !== 90)
        && (restriction.controllerOnly !== true || controller.id === seat.id)
        ? [restriction]
        : []
    })
  sourceRestrictions.push(...extraUntapRestrictionsFromPlayerEffects(turnState, seat.id))
  const hasMatrixRestriction = sourceRestrictions.some((restriction) => restriction.chosenType === true)
  const initialTappedCards = (seat.battlefieldCards ?? []).filter((card) => card.rotation === 90)
  const hasUntapRestrictionForAllPermanents = sourceRestrictions.some((restriction) =>
    restriction.chosenType === true || restriction.type === 'permanent')
  const restrictionMatchesCard = (restriction, card) => {
    const characteristics = deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    )
    const typeLine = characteristics.typeLine.split(/\s+[—-]/, 1)[0]
    if (restriction.type === 'artifact') return /\bArtifact\b/i.test(typeLine)
    if (restriction.type === 'land') return /\bLand\b/i.test(typeLine)
    if (restriction.type === 'nonbasicLand') {
      return /\bLand\b/i.test(typeLine) && !/\bBasic\b/i.test(typeLine)
    }
    if (restriction.type === 'creature') {
      if (!/\bCreature\b/i.test(typeLine) || !Number.isSafeInteger(characteristics.power)) return false
      return (restriction.powerAtMost === undefined
        || characteristics.power <= restriction.powerAtMost)
        && (restriction.powerAtLeast === undefined
          || characteristics.power >= restriction.powerAtLeast)
    }
    return restriction.type === 'permanent'
  }
  const initialTappedIds = initialTappedCards.filter((card) =>
    hasUntapRestrictionForAllPermanents
      || sourceRestrictions.some((restriction) => restrictionMatchesCard(restriction, card)))
    .map((card) => card.id)
  turnState.untapRestrictions = sourceRestrictions
  turnState.optionalUntapCardIds = [...new Set([...(seat.battlefieldCards ?? [])
    .filter((card) => card.rotation === 90
      && mayChooseNotToUntap(card))
    .map((card) => card.id),
  ...((sourceRestrictions.length > 0 || hasMatrixRestriction) ? initialTappedIds : [])])]
  const groupsToPhaseIn = Array.isArray(seat.phasedOutPermanentGroups)
    ? seat.phasedOutPermanentGroups
    : []
  seat.phasedOutPermanentGroups = []
  const phasedOutCardIds = new Set()

  // P6.3C: Rasputin Dreamweaver — record which permanents started the turn untapped before untap step runs.
  recordStartedTurnUntapped(seats, turnState)
  // P6.5A: Power Surge — record untapped lands per seat at the beginning of this turn (before untapping).
  captureUntappedLandsAtTurnStart(seats, turnState, true)
  for (const card of [...(seat.battlefieldCards ?? [])]) {
    const characteristics = deriveCardCharacteristics(
      card,
      turnState.continuousEffects ?? [],
      seats,
      turnState,
    )
    if (!characteristics.keywords.some((keyword) =>
      keyword.toLocaleLowerCase('en') === 'phasing') || phasedOutCardIds.has(card.id)
      // B3: "it can't phase out".
      || !canPhaseOut(card)) continue
    const pending = [card]
    const groupCards = []
    while (pending.length > 0) {
      const current = pending.pop()
      if (!current || phasedOutCardIds.has(current.id)) continue
      const controller = seats.find((item) => item.battlefieldCards?.some((permanent) =>
        permanent.id === current.id))
      if (!controller) continue
      phasedOutCardIds.add(current.id)
      groupCards.push({
        controllerSeatId: controller.id,
        battlefieldIndex: controller.battlefieldCards.findIndex((permanent) => permanent.id === current.id),
        card: current,
      })
      for (const attachment of seats.flatMap((item) => item.battlefieldCards ?? [])) {
        if (attachment.attachedToCardId === current.id && !phasedOutCardIds.has(attachment.id)) {
          pending.push(attachment)
        }
      }
    }
    for (const controller of seats) {
      const groupCardIds = new Set(groupCards
        .filter((entry) => entry.controllerSeatId === controller.id)
        .map((entry) => entry.card.id))
      if (groupCardIds.size > 0) {
        controller.battlefieldCards = controller.battlefieldCards.filter((permanent) =>
          !groupCardIds.has(permanent.id))
      }
    }
    if (groupCards.length > 0) {
      seat.phasedOutPermanentGroups.push({ id: card.id, cards: groupCards })
      // B3: reported for "whenever this phases out" (702.26).
      untapEvents.push(...groupCards.map((entry) => phaseEvent('permanent-phased-out', entry.card, entry.controllerSeatId, entry.card.id !== card.id)))
    }
  }

  // "Lands/creatures you control don't untap during your next untap step" (EF1 / RV38S CR 611.2c).
  const landsLocked = consumePlayerEffects(turnState, 'landsDontUntapNextUntapStep', seat.id).length > 0
  const creaturesLocked = consumePlayerEffects(turnState, 'creaturesDontUntapNextUntapStep', seat.id).length > 0 || allCreaturesLocked
  // P6.3C: Rasputin Dreamweaver — record which permanents started the turn untapped before untap step runs.
  recordStartedTurnUntapped(seats, turnState)
  // P6.5A: Power Surge — record untapped lands per seat at the beginning of this turn (before untapping).
  captureUntappedLandsAtTurnStart(seats, turnState, true)
  for (const card of [...(seat.battlefieldCards ?? [])]) {
    if (card.returnAtNextUntap === true) {
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      delete card.returnAtNextUntap
      const response = moveCardToHand(seats, { id: card.id, targetSeatId: ownerSeatId })
      if (!response.ok) throw new Error(response.error)
      continue
    }
    if (card.doesNotUntapNextTurn === true) {
      delete card.doesNotUntapNextTurn
      continue
    }
    if (Number.isSafeInteger(card.doesNotUntapNextUntapSteps) && card.doesNotUntapNextUntapSteps > 0) {
      card.doesNotUntapNextUntapSteps -= 1
      if (card.doesNotUntapNextUntapSteps <= 0) delete card.doesNotUntapNextUntapSteps
      continue
    }
    if (isAuraCounterUntapPrevented(seats, turnState, card, { cardHasRule, hasLostAllAbilities })) {
      continue
    }
    const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    if (landsLocked && /\bLand\b/i.test(characteristics.typeLine ?? '')) continue
    if (creaturesLocked && isCreature(card, characteristics)) continue
    if (isCreature(card, characteristics)
      && /\bLegendary\b/i.test(characteristics.typeLine.split(/\s+[—-]/, 1)[0])
      && seats.some((controller) => (controller.battlefieldCards ?? []).some((source) =>
        getCardSpell(source)?.statics.preventsLegendaryCreaturesUntapping === true))) continue
    const powerUntapRestrictionApplies = sourceRestrictions.some((restriction) =>
      restriction.type === 'creature'
      && (Number.isSafeInteger(restriction.powerAtMost)
        || Number.isSafeInteger(restriction.powerAtLeast))
      && isCreature(card, characteristics)
      && (restriction.powerAtMost === undefined
        || characteristics.power <= restriction.powerAtMost)
      && (restriction.powerAtLeast === undefined
        || characteristics.power >= restriction.powerAtLeast))
    if (powerUntapRestrictionApplies) continue
    if (characteristics.doesNotUntap === true) continue
    if (card.attachedDoesNotUntapWhileAttached === true
      || Object.values(card.attachedEquipmentModifiersBySourceId ?? {})
        .some((modifier) => modifier.doesNotUntapWhileAttached === true)) continue
    if (landHasRule(getLandRulesDefinition(card), 'doesNotUntapWithDepletionCounter')
      && Number.isSafeInteger(card.depletionCounters) && card.depletionCounters > 0) continue
    if (landHasRule(getLandRulesDefinition(card), 'doesNotUntapDuringUntap')) continue
    if (getCardSpell(card)?.statics.doesNotUntap === true) continue
    const hasTsabosWeb = seats.some((controller) =>
      (controller.battlefieldCards ?? []).some((permanent) =>
        cardHasRule(permanent, 'landsWithNonManaAbilitiesDontUntap', seats, turnState) === true))
    if (hasTsabosWeb && /\bLand\b/i.test(card.type_line ?? '')) {
      const abilities = [
        ...(getLandRulesDefinition(card)?.activatedAbilities ?? []).map((ability) => normalizeActivated(ability)),
        ...getCardActivatedAbilities(card),
      ]
      const hasNonManaActivatedAbility = abilities.some((ability) =>
        !(ability.effect ?? []).every((instruction) => instruction.mana !== undefined || instruction.type === 'addMana'))
        || (card.oracle_text ?? '').split(/\r?\n/).some((line) =>
          /^[^:]+:\s*(?!Add\b).+\.$/i.test(line))
      if (hasNonManaActivatedAbility) continue
    }
    if (/^This artifact doesn't untap during your untap step\.$/im.test(card.oracle_text ?? '')) continue
    const tappedSourceIds = card.doesNotUntapWhileSourceTappedCardIds ?? []
    const tappedSources = tappedSourceIds.filter((sourceCardId) => {
      const source = findBattlefieldCard(seats, sourceCardId)
      return source?.card.rotation === 90 || tappedSourcesAtUntapStart.has(sourceCardId)
    })
    if (tappedSources.length > 0) {
      card.doesNotUntapWhileSourceTappedCardIds = tappedSources
      continue
    }
    delete card.doesNotUntapWhileSourceTappedCardIds
    const battlefieldUntapSources = (card.doesNotUntapWhileSourceOnBattlefieldCardIds ?? [])
      .filter((sourceCardId) => findBattlefieldCard(seats, sourceCardId))
    if (battlefieldUntapSources.length > 0) {
      card.doesNotUntapWhileSourceOnBattlefieldCardIds = battlefieldUntapSources
      continue
    }
    delete card.doesNotUntapWhileSourceOnBattlefieldCardIds
    // "For as long as you control <source>" (UT1).
    const controlledUntapSources = (card.doesNotUntapWhileSourceControlled ?? [])
      .filter((lock) => findBattlefieldCard(seats, lock.cardId)?.seat.id === lock.seatId)
    if (controlledUntapSources.length > 0) {
      card.doesNotUntapWhileSourceControlled = controlledUntapSources
      continue
    }
    delete card.doesNotUntapWhileSourceControlled
    if (card.rotation === 90) {
      // P6.3E: Untap replacement effects (Freyalise's Winds, Bewitching Leechcraft).
      if (applyP63eUntapReplacements(seats, turnState, seat, card, characteristics, untapEvents, cardHasRule) === 'skip') {
        continue
      }
      // P6.4F (Glyph of Delusion): doesn't untap during controller's untap step if it has a glyph counter.
      if (card.glyphDelusionDontUntap === true
        && (card.glyphDelusionExits === undefined || card.glyphDelusionExits === (card.battlefieldExits ?? 0))
        && getCounterAmount(card, 'glyph') > 0) {
        continue
      }
      const stunCounters = getCounterAmount(card, 'stun')
      if (stunCounters > 0) {
        if (!isStunCounterRemovalProhibited(seats, turnState, seat.id, cardHasRule)) {
          adjustPermanentCounter(card, 'stun', -1)
        }
        continue
      }
      card.rotation = 0
      untapEvents.push({ type: 'permanent-became-untapped', cardId: card.id,
        seatId: seat.id, ownerSeatId: Number.isSafeInteger(card.ownerSeatId)
          ? card.ownerSeatId : seat.id, name: card.name, typeLine: card.type_line,
        keywords: card.keywords ?? [], duringUntapStep: true })
    }
  }
  const deferredControlReturnSourceIds = new Set(turnState.optionalUntapCardIds ?? [])
  const linkedControlSourceIds = new Set(seats.flatMap((controller) =>
    (controller.battlefieldCards ?? [])
      .filter((card) => card.controlLinkedRequiresSourceTapped === true
        && typeof card.controlLinkedSourceCardId === 'string')
      .map((card) => card.controlLinkedSourceCardId)))
  // B3: the phasing-in is reported (`permanent-phased-in`) with the untap step's other events.
  const lateEvents = []
  for (const sourceCardId of linkedControlSourceIds) {
    if (!deferredControlReturnSourceIds.has(sourceCardId)) {
      restoreControlLinkedPermanents(seats, sourceCardId, false, { turnState, events: lateEvents })
    }
  }
  for (const group of groupsToPhaseIn) {
    if (Number.isSafeInteger(group.ferrisWheelSeatId)) {
      seat.phasedOutPermanentGroups.push(group)
      continue
    }
    if (typeof group.phaseInOnlyWhenSourceLeavesCardId === 'string') {
      const sourceStillOnBattlefield = seats.some((controller) =>
        (controller.battlefieldCards ?? []).some((permanent) =>
          permanent.id === group.phaseInOnlyWhenSourceLeavesCardId))
      if (sourceStillOnBattlefield) {
        seat.phasedOutPermanentGroups.push(group)
        continue
      }
    }
    if (typeof group.phaseInOnlyWhenSourceUntappedCardId === 'string') {
      const source = seats.flatMap((controller) => controller.battlefieldCards ?? [])
        .find((permanent) => permanent.id === group.phaseInOnlyWhenSourceUntappedCardId)
      if (source && source.rotation === 90) {
        seat.phasedOutPermanentGroups.push(group)
        continue
      }
    }
    if (arePermanentsPreventedFromPhasingIn(seats, turnState, cardHasRule, hasLostAllAbilities)) {
      seat.phasedOutPermanentGroups.push(group)
      continue
    }
    if (isPhasedGroupLockedByControlledSource(seats, group)) {
      seat.phasedOutPermanentGroups.push(group)
      continue
    }
    if (group.cantPhaseInUntilEndOfControllerNextTurn) {
      const lock = group.cantPhaseInUntilEndOfControllerNextTurn
      const lockActive = !(turnState.turnNumber > lock.createdTurnNumber
        && Number.isSafeInteger(lock.controllerSeatId)
        && ((turnState.completedTurnsBySeatId?.[lock.controllerSeatId] ?? 0) > (lock.completedTurnsAtCreation ?? 0)))
      if (lockActive) {
        seat.phasedOutPermanentGroups.push(group)
        continue
      }
    }
    lateEvents.push(...phaseInPermanentGroup(seats, group))
  }
  turnState.pendingUntapEvents = [...(turnState.pendingUntapEvents ?? []), ...untapEvents, ...lateEvents]
}
