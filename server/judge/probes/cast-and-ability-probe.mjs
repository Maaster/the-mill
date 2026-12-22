// Dry-run spell-casting, land-play, activated-ability, and keyword-ability probes
// for the Rules Judge Bot. Receives symbol-preserving `cloneState` & `inferCrHintFromError`
// from `action-probe.mjs` so there are zero circular imports.

import { estimateTotalAvailableMana, parseManaCostString, solveManaForCost } from '../../ai/mana-solver.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardKeywordAbilitySummary,
  getCardLandRulesDefinitions,
  getCardSpellDefinition,
  getCardSpellSummary,
  getPlayerStatics,
} from '../../card-rules.mjs'
import { diagnoseLandCondition } from '../../engine/hideaway.mjs'
import { getLandRulesDefinition, hasLostAllAbilities } from '../../rules-characteristics.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  getBasicLandManaColor,
  getLandManaAbilityOptionsForGame,
  getLandManaOptionsForGame,
} from '../../rules-engine.mjs'
import { isSorcerySpeedWindow } from '../../rules-state/serialized-action-helpers.mjs'
import { getSupportedLandManaAbilityOptions, getSupportedLandManaOptions } from '../../table-view.mjs'

export function probeBattlefieldLandAbilities(
  clonedSeats,
  clonedTurnState,
  actorSeatId,
  card,
  { cloneState, inferCrHintFromError },
) {
  const blockers = []
  const legalActions = []
  const landDef = getLandRulesDefinition(card) ?? getCardLandRulesDefinitions(card)?.[0] ?? null
  const abilities = Array.isArray(landDef?.activatedAbilities) ? landDef.activatedAbilities : []

  if (abilities.length === 0) return { blockers, legalActions }

  if (hasLostAllAbilities(card, clonedSeats, clonedTurnState)) {
    blockers.push({
      code: 'lost_all_abilities',
      action: 'activate',
      reason: `${card.name} has lost its abilities due to a continuous effect on the battlefield.`,
      crHint: '613.1f',
    })
    return { blockers, legalActions }
  }

  abilities.forEach((ability, index) => {
    const label = ability.label ?? `Activated ability #${index + 1}`
    if (ability.activationCondition) {
      const condDiag = diagnoseLandCondition(clonedSeats, clonedTurnState, actorSeatId, ability.activationCondition)
      if (!condDiag.ok) {
        blockers.push({
          code: 'activation_condition_unmet',
          action: `activate_ability_${index}`,
          reason: condDiag.error,
          details: { abilityIndex: index, abilityLabel: label, ...condDiag.details },
          crHint: ability.activationCondition.type?.startsWith('hideaway') ? '702.75a' : '602.2',
        })
        return
      }
    }

    const testSeats = cloneState(clonedSeats)
    const testTurn = cloneState(clonedTurnState)
    try {
      const res = activateLandAbility(testSeats, testTurn, actorSeatId, card.id, index)
      if (res?.ok) {
        legalActions.push({ action: `activate_ability_${index}`, label })
      } else if (res?.error) {
        if (/choose a|select a|target/i.test(res.error) && !/no legal|can't target|cannot target|hexproof|shroud|protection/i.test(res.error)) {
          legalActions.push({ action: `activate_ability_${index}`, label, note: res.error })
        } else {
          blockers.push({
            code: 'activate_ability_rejected',
            action: `activate_ability_${index}`,
            reason: res.error,
            details: { abilityIndex: index, abilityLabel: label },
            crHint: inferCrHintFromError(res.error),
          })
        }
      }
    } catch (err) {
      blockers.push({
        code: 'probe_error',
        action: `activate_ability_${index}`,
        reason: err instanceof Error ? err.message : String(err),
      })
    }
  })

  return { blockers, legalActions }
}

export function probeKeywordAbilities(
  clonedSeats,
  clonedTurnState,
  actorSeatId,
  card,
  zone,
  { cloneState, inferCrHintFromError },
) {
  const blockers = []
  const legalActions = []
  let summary = null
  try {
    summary = getCardKeywordAbilitySummary(card, clonedSeats, clonedTurnState)
  } catch {
    return { blockers, legalActions }
  }
  if (!summary || typeof summary !== 'object') return { blockers, legalActions }

  for (const [abilityName, meta] of Object.entries(summary)) {
    if (!meta || (meta.sourceZone && meta.sourceZone !== zone)) continue
    const testSeats = cloneState(clonedSeats)
    const testTurn = cloneState(clonedTurnState)
    try {
      const res = activateKeywordAbility(testSeats, testTurn, actorSeatId, card.id, abilityName)
      if (res?.ok) {
        legalActions.push({ action: `keyword_${abilityName}`, label: meta.keyword ?? abilityName })
      } else if (res?.error) {
        if (/choose a|select a/i.test(res.error) && !/no legal|can't|cannot/i.test(res.error)) {
          legalActions.push({ action: `keyword_${abilityName}`, label: meta.keyword ?? abilityName, note: res.error })
        } else {
          blockers.push({
            code: 'keyword_ability_rejected',
            action: `keyword_${abilityName}`,
            reason: res.error,
            details: { abilityName, keyword: meta.keyword ?? abilityName },
            crHint: inferCrHintFromError(res.error),
          })
        }
      }
    } catch {
      // Ignore probe crashes on exotic choice-only keywords.
    }
  }

  return { blockers, legalActions }
}

function hydrateManaSourcesForSolver(seats, turnState) {
  const rulesEnabled = turnState?.rulesEnabled !== false
  return (seats ?? []).map((s) => ({
    ...s,
    battlefieldCards: (s.battlefieldCards ?? []).map((perm) => {
      if (!perm || perm.isFlipped) return perm
      const hasExisting = (Array.isArray(perm.landManaAbilityOptions) && perm.landManaAbilityOptions.length > 0)
        || (Array.isArray(perm.landManaOptions) && perm.landManaOptions.length > 0)
        || Boolean(perm.basicLandManaColor)
      if (hasExisting) return perm
      const basicLandManaColor = getBasicLandManaColor(perm)
      const landManaOptions = getSupportedLandManaOptions(
        perm,
        seats,
        turnState,
        rulesEnabled ? getLandManaOptionsForGame : undefined,
      )
      const landManaAbilityOptions = getSupportedLandManaAbilityOptions(
        perm,
        seats,
        turnState,
        rulesEnabled ? getLandManaAbilityOptionsForGame : undefined,
      )
      return {
        ...perm,
        ...(basicLandManaColor ? { basicLandManaColor } : {}),
        ...(landManaOptions.length > 0 ? { landManaOptions } : {}),
        ...(landManaAbilityOptions.length > 0 ? { landManaAbilityOptions } : {}),
      }
    }),
  }))
}

export function probeSpellCast(
  clonedSeats,
  clonedTurnState,
  actorSeatId,
  card,
  { cloneState, inferCrHintFromError },
) {
  const blockers = []
  const legalActions = []

  const seat = clonedSeats.find((s) => s.id === actorSeatId)
  const summary = getCardSpellSummary(card, clonedSeats, clonedTurnState, actorSeatId)
  const definition = getCardSpellDefinition(card)

  if (/\bLand\b/i.test(card.type_line ?? '') && !definition) {
    if (!isSorcerySpeedWindow(clonedTurnState, actorSeatId)) {
      blockers.push({
        code: 'land_timing',
        action: 'play_land',
        reason: 'You can play a land only during your main phase when the stack is empty and you have priority.',
        crHint: '305.1',
      })
    } else {
      const landsPlayed = Number.isSafeInteger(clonedTurnState.landPlaysThisTurn)
        ? clonedTurnState.landPlaysThisTurn
        : (clonedTurnState.landPlayUsedThisTurn ? 1 : 0)
      const statics = getPlayerStatics(clonedSeats, clonedTurnState, actorSeatId)
      const maxLands = statics?.unlimitedLandPlays ? Infinity : 1 + (statics?.additionalLandPlays ?? 0)
      if (landsPlayed >= maxLands) {
        blockers.push({
          code: 'land_play_limit',
          action: 'play_land',
          reason: `You have already played ${landsPlayed} land(s) this turn (limit: ${maxLands}).`,
          details: { landPlaysThisTurn: landsPlayed, maxLands },
          crHint: '305.2',
        })
      } else {
        legalActions.push({ action: 'play_land', label: `Play ${card.name}` })
      }
    }
    return { blockers, legalActions }
  }

  if (card.mana_cost && seat) {
    try {
      const parsed = parseManaCostString(card.mana_cost)
      if (parsed) {
        const solverSeats = hydrateManaSourcesForSolver(clonedSeats, clonedTurnState)
        const solverSeat = solverSeats.find((s) => s.id === actorSeatId) ?? seat
        const solved = solveManaForCost(solverSeats, solverSeat, card.mana_cost, { turnState: clonedTurnState })
        if (!solved.canPay) {
          const available = estimateTotalAvailableMana(solverSeats, solverSeat, clonedTurnState)
          blockers.push({
            code: 'insufficient_mana',
            action: 'cast',
            reason: `Not enough available mana to pay ${card.mana_cost} (estimated available mana: ${available}).`,
            details: { manaCost: card.mana_cost, estimatedAvailableMana: available },
            crHint: '601.2h',
          })
        }
      }
    } catch {
      // Ignore mana solver edge cases for X / unusual costs.
    }
  }

  if (definition) {
    const testSeats = cloneState(clonedSeats)
    const testTurn = cloneState(clonedTurnState)
    try {
      const res = castSpell(testSeats, testTurn, actorSeatId, card.id, definition, {}, getBattlefieldTriggeredAbilities, {})
      if (res?.ok) {
        legalActions.push({ action: 'cast', label: `Cast ${card.name}` })
      } else if (res?.error) {
        if (/choose a|select a|target/i.test(res.error) && !/no legal|can't target|cannot target|hexproof|shroud|protection/i.test(res.error)) {
          legalActions.push({ action: 'cast', label: `Cast ${card.name}`, note: res.error })
        } else {
          blockers.push({
            code: 'cast_rejected',
            action: 'cast',
            reason: res.error,
            details: { speed: summary?.speed ?? null },
            crHint: inferCrHintFromError(res.error),
          })
        }
      }
    } catch (err) {
      blockers.push({
        code: 'cast_probe_error',
        action: 'cast',
        reason: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return { blockers, legalActions }
}
