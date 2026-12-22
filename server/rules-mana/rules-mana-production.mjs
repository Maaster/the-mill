import { keepRestrictedManaUntilEndOfTurn } from '../engine/mana-ability-helpers.mjs'
// Canonical mana production by a rules effect: Damping Sphere, spending
// restrictions, provenance for spend effects, Firebending, mana that lasts
// until end of turn, and the mana-produced event. Moved unchanged from the
// legacy `addMana` executor; the amount is now supplied by the caller.

import { findBattlefieldCard, hasLostAllAbilities, deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { getTapPermanentManaMultiplier } from '../engine/domains/tokens-and-counters.mjs'
import { hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { hasColoredManaToWhiteReplacement } from '../engine/domains/layers-and-text.mjs'
import { getChaosMoonModesThisTurn } from '../engine/domains/zone-and-target-rules.mjs'
import { applyLandManaReplacementColor, isBasicLandCard, recordPlayerBend } from '../engine/domains/mana-rules.mjs'
import { manaActivation } from '../engine/mana-spend-programs.mjs'
import { addTriggeredManaWhenTapped, isSnowSource, noteSnowMana } from './triggered-mana.mjs'

// `spec`: the legacy mana description ({ seatId, color, spellRestriction,
// spendEffect, artifactManaEffect, firebending, persistsUntilEndOfTurn }).
// `resolveAmount(seat)` returns the amount for the receiving player.
// Returns an error message, or undefined.
export function addManaForRules(seats, turnState, stackObject, spec, events, resolveAmount, options = {}) {
  let dampingAmount = null
  const seat = seats.find((item) => item.id === spec.seatId && !item.isEliminated)
  if (!seat) return 'The mana controller is no longer in the game.'
  const landSource = findBattlefieldCard(seats, stackObject.sourceCardId)
  if (stackObject.manaAbility === true && stackObject.tappedForMana === true
    && landSource && /\bLand\b/i.test(landSource.card.type_line ?? '')
    && stackObject.dampingSphereReplacementApplied === true) return undefined
  if (stackObject.manaAbility === true && stackObject.tappedForMana === true
    && landSource && /\bLand\b/i.test(landSource.card.type_line ?? '')
    && seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) =>
      cardHasRule(permanent, 'replacesMultiManaLandTapWithColorless', seats, turnState) === true
      && permanent.id !== landSource.card.id))) {
    const totalProduced = stackObject.instructions
      .map((item) => item.mana ?? (item.type === 'addMana' ? item : null))
      .filter(Boolean)
      .reduce((total, item) => total + (Number.isSafeInteger(item.amount)
        ? item.amount : 1), 0)
    if (totalProduced >= 2) {
      stackObject.dampingSphereReplacementApplied = true
      spec = { ...spec, color: 'colorless', amount: totalProduced,
        spellRestriction: undefined }
      dampingAmount = totalProduced
    }
  }
  const rawAmount = dampingAmount ?? resolveAmount(seat)
  if (!Number.isSafeInteger(rawAmount) || rawAmount < 0 || rawAmount > 999) {
    return 'The scaled mana amount is invalid.'
  }
  const tapMultiplier = stackObject.manaAbility === true && stackObject.tappedForMana === true
    ? getTapPermanentManaMultiplier(seats, turnState, seat.id, cardHasRule, hasLostAllAbilities)
    : 1
  const amount = Math.min(999, rawAmount * tapMultiplier)
  if (amount === 0) return undefined
  // P6.3F: Land mana replacements on activated land mana abilities (Hall of Gemstone, Pale Moon, Pulse of Llanowar).
  if (stackObject.manaAbility === true && stackObject.tappedForMana === true
    && landSource && /\bLand\b/i.test(landSource.card.type_line ?? '')) {
    const replacedColor = applyLandManaReplacementColor(
      seats, turnState, landSource.card, landSource.seat?.id ?? seat.id, spec.color,
      { chosenColor: stackObject.chosenManaColor ?? null },
    )
    if (replacedColor !== spec.color) spec = { ...spec, color: replacedColor }
    // P6.4E: Chaos Moon — even permanent count: Mountain produces colorless instead of any other type.
    const landChars = deriveCardCharacteristics(landSource.card, turnState?.continuousEffects ?? [], seats, turnState)
    const landTypeLine = String(landChars?.typeLine ?? landSource.card.type_line ?? '')
    const chaosModes = getChaosMoonModesThisTurn(turnState)
    if (/\bMountain\b/i.test(landTypeLine) && chaosModes.includes('even')) {
      spec = { ...spec, color: 'colorless' }
    }
  }
  // P6.3C: False Dawn — "Until end of turn, spells and abilities you control that would add colored mana instead add that much white mana."
  if (['blue', 'black', 'red', 'green'].includes(spec.color)
    && hasColoredManaToWhiteReplacement(seats, turnState, stackObject?.controllerSeatId ?? seat.id, hasPlayerEffect)) {
    spec = { ...spec, color: 'white' }
  }
  const recordSpendProvenance = () => {
    const sourceCardSnapshot = stackObject.cardSnapshot
    const sourceTypeLine = sourceCardSnapshot?.type_line ?? ''
    const isArtifactSource = /\bArtifact\b/i.test(sourceTypeLine)
    const isCreatureSource = /\bCreature\b/i.test(sourceTypeLine)
      || Boolean(landSource && (!sourceTypeLine || landSource.card.name === sourceCardSnapshot?.name)
        && /\bCreature\b/i.test(deriveCardCharacteristics(landSource.card, turnState?.continuousEffects ?? [], seats, turnState)?.typeLine ?? ''))
    const isTreasureSource = /\bTreasure\b/i.test(sourceTypeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
    const isBasicLand = isBasicLandCard(sourceCardSnapshot)
      || Boolean(landSource && (!sourceTypeLine || landSource.card.name === sourceCardSnapshot?.name) && isBasicLandCard(landSource.card))
    if (!spec.spendEffect && !isArtifactSource && !isCreatureSource && !isTreasureSource && !isBasicLand) return undefined
    seat.landManaProvenance ??= []
    const activation = spec.spendEffect ? manaActivation(seat, stackObject) : undefined
    for (let index = 0; index < amount; index += 1) {
      seat.landManaProvenance.push({
        color: spec.color,
        sourceCardId: stackObject.sourceCardId,
        sourceCardName: sourceCardSnapshot?.name ?? '',
        sourceSeatId: seat.id,
        ...(isArtifactSource ? { manaSourceType: 'artifact' } : {}),
        ...(isCreatureSource ? { sourceIsCreature: true } : {}),
        ...(isTreasureSource ? { fromTreasure: true } : {}),
        ...(isBasicLand ? { fromBasicLand: true } : {}),
        ...(spec.artifactManaEffect
          ? { artifactManaEffect: spec.artifactManaEffect }
          : {}),
        ...(spec.spellRestriction
          ? { spellRestriction: spec.spellRestriction }
          : {}),
        ...(spec.spendEffect ? { effect: { ...spec.spendEffect }, activation } : {}),
      })
    }
  }
  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  if (spec.spellRestriction) {
    seat.restrictedManaCounters ??= {}
    seat.restrictedManaCounters[spec.spellRestriction] ??= {
      white: 0,
      blue: 0,
      black: 0,
      red: 0,
      green: 0,
      colorless: 0,
    }
    const restrictedMana = seat.restrictedManaCounters[spec.spellRestriction]
    const currentRestrictedMana = restrictedMana[spec.color] ?? 0
    if (!Number.isSafeInteger(currentRestrictedMana) || currentRestrictedMana < 0
      || currentRestrictedMana + amount > Number.MAX_SAFE_INTEGER) {
      return 'The restricted mana pool cannot accept that much mana.'
    }
    restrictedMana[spec.color] = currentRestrictedMana + amount
    // B4: "Until end of turn, you don't lose this mana" (engine/restricted-mana-pool.mjs).
    if (spec.persistsUntilEndOfTurn === true) keepRestrictedManaUntilEndOfTurn(seat, spec.spellRestriction, spec.color, amount)
    recordSpendProvenance()
    const manaEv = {
      type: 'mana-produced',
      sourceCardId: stackObject.sourceCardId,
      seatId: seat.id,
      manaColors: [spec.color],
      typeLine: stackObject.cardSnapshot?.type_line ?? '',
      isBasicLand: /\bBasic\b/i.test(
        (stackObject.cardSnapshot?.type_line ?? '').split('—', 1)[0],
      ),
      isLandAbility: stackObject.manaAbility === true
        && /\bLand\b/i.test(stackObject.cardSnapshot?.type_line ?? ''),
      isPermanentTappedForMana: stackObject.tappedForMana === true,
    }
    Object.defineProperty(manaEv, 'amount', { value: amount, enumerable: false, configurable: true })
    Object.defineProperty(manaEv, 'isManaAbility', { value: stackObject.manaAbility === true, enumerable: false, configurable: true })
    events.push(manaEv)
    return undefined
  }
  const currentMana = seat.manaCounters[spec.color] ?? 0
  const isFirebending = spec.color === 'red'
    && spec.firebending !== false
    && spec.persistsUntilEndOfTurn !== true
    && (spec.firebending === true
      || spec.isFirebendingAbility === true
      || (stackObject?.kind === 'triggeredAbility'
        && Array.isArray(stackObject.instructions)
        && stackObject.instructions.some((inst) =>
          /\bfirebending\b|\buntil end of combat, you don't lose this mana\b/i.test(String(inst?.label ?? ''))
          || Array.isArray(inst?.program) && inst.program.some((step) => step?.op === 'addMana' && step.firebending === true))))
  seat.firebendingManaCounters ??= { red: 0 }
  const persistentMana = isFirebending ? seat.firebendingManaCounters.red ?? 0 : 0
  if (!Number.isSafeInteger(currentMana) || currentMana < 0
    || currentMana + amount > Number.MAX_SAFE_INTEGER
    || isFirebending && (!Number.isSafeInteger(persistentMana) || persistentMana < 0
      || persistentMana + amount > Number.MAX_SAFE_INTEGER)) {
    return 'The mana pool cannot accept that much mana.'
  }
  if (spec.persistsUntilEndOfTurn === true) {
    seat.endOfTurnManaCounters ??= {
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
    }
    const persistentMana = seat.endOfTurnManaCounters[spec.color] ?? 0
    if (!Number.isSafeInteger(persistentMana) || persistentMana < 0
      || persistentMana + amount > Number.MAX_SAFE_INTEGER) {
      return 'The mana pool cannot accept that much persistent mana.'
    }
    seat.endOfTurnManaCounters[spec.color] = persistentMana + amount
  }
  seat.manaCounters[spec.color] = currentMana + amount
  if (isSnowSource(seats, turnState, landSource?.card ?? stackObject.cardSnapshot)) noteSnowMana(seat, spec.color, amount)
  recordSpendProvenance()
  // SN7: triggered mana abilities watching the permanent tapped for mana
  // (605.1b), once for the mana ability.
  if (stackObject.manaAbility === true && stackObject.tappedForMana === true && (landSource || stackObject.tapAdditions)
    && stackObject.triggeredManaAdded !== true) {
    stackObject.triggeredManaAdded = true
    // RV46S: also for a permanent sacrificed or exiled to pay for the ability (`tapAdditions`).
    events.push(...addTriggeredManaWhenTapped(seats, turnState, landSource?.card,
      landSource?.seat ?? seats.find((item) => item.id === stackObject.controllerSeatId) ?? seat, [spec.color], stackObject.tapAdditions, options))
  }
  if (isFirebending) {
    seat.firebendingManaCounters.red = persistentMana + amount
  }
  if (spec.isFirebendingAbility === true) {
    recordPlayerBend(turnState, seat.id, 'firebend', events, seats)
  }
  const manaEv = {
    type: 'mana-produced',
    sourceCardId: stackObject.sourceCardId,
    seatId: seat.id,
    manaColors: [spec.color],
    typeLine: stackObject.cardSnapshot?.type_line ?? '',
    isBasicLand: /\bBasic\b/i.test(
      (stackObject.cardSnapshot?.type_line ?? '').split('—', 1)[0],
    ),
    isLandAbility: stackObject.manaAbility === true
      && /\bLand\b/i.test(stackObject.cardSnapshot?.type_line ?? ''),
    isPermanentTappedForMana: stackObject.tappedForMana === true,
  }
  Object.defineProperty(manaEv, 'amount', { value: amount, enumerable: false, configurable: true })
  Object.defineProperty(manaEv, 'isManaAbility', { value: stackObject.manaAbility === true, enumerable: false, configurable: true })
  events.push(manaEv)
  return undefined
}
