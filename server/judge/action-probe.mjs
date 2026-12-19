// Read-only, dry-run rules-engine action prober for the Rules Judge Bot.
// Always runs on a `structuredClone` of `(seats, turnState)` so live game state is never mutated.

import { estimateTotalAvailableMana, parseManaCostString, solveManaForCost } from '../ai/mana-solver.mjs'
import { cardHasRule, getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardLandRulesDefinitions, getCardRuleDefinition, getCardSpellDefinition, getCardSpellSummary, getPlayerStatics } from '../card-rules.mjs'
import { canBlockAttacker } from '../combat-rules/legality.mjs'
import { declareAttacker, declareBlocker } from '../combat-rules.mjs'
import { attackDeclarationRestrictionError, blockDeclarationRestrictionError } from '../engine/combat-restrictions.mjs'
import { diagnoseLandCondition } from '../engine/hideaway.mjs'
import { deriveCardCharacteristics, getLandRulesDefinition, hasLostAllAbilities } from '../rules-characteristics.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  getBasicLandManaColor,
  getLandManaAbilityOptionsForGame,
  getLandManaOptionsForGame,
} from '../rules-engine.mjs'
import { getSupportedLandManaAbilityOptions, getSupportedLandManaOptions } from '../table-view.mjs'
import { canViewerSeeLocatedCard, findCardInGame, isPublicScope } from './visibility.mjs'
import { getPendingInteraction } from '../rules-state/pending-interaction.mjs'
import {
  hasCardKeyword,
  hasSummoningSickness,
  isCardCreature,
  isSorcerySpeedWindow,
} from '../rules-state/serialized-action-helpers.mjs'

function playerNameOf(seats, seatId) {
  const seat = (seats ?? []).find((s) => s.id === seatId)
  return seat?.playerName || (seatId ? `Player ${seatId}` : 'Unknown player')
}

function findPendingChoiceBlocker(seats, turnState, actorSeatId) {
  const pending = getPendingInteraction(turnState, seats, { includePregame: true })
  if (!pending) return null
  if (pending.kind === 'keywordChoice' || pending.kind === 'rhysticCavePayment') {
    const chooser = pending.seatId
    const choiceKind = pending.payload?.kind ?? 'decision'
    return {
      code: 'pending_choice',
      action: 'general',
      reason: chooser === actorSeatId
        ? `You must finish resolving your pending choice (${choiceKind}) before taking other actions.`
        : `Waiting for ${playerNameOf(seats, chooser)} to resolve a pending choice (${choiceKind}).`,
      details: { chooserSeatId: chooser, kind: pending.payload?.kind ?? null },
      crHint: '117.1',
    }
  }
  if (pending.kind === 'wardPayment') {
    return {
      code: 'pending_ward_payment',
      action: 'general',
      reason: `Waiting for ${playerNameOf(seats, pending.seatId)} to decide whether to pay Ward.`,
      crHint: '702.21a',
    }
  }
  if (pending.kind === 'pregame') {
    return {
      code: 'pregame_window',
      action: 'general',
      reason: `Game is in the pregame window (${pending.payload?.phase ?? 'pregame'}), waiting on ${playerNameOf(seats, pending.seatId)}.`,
      crHint: '103.6',
    }
  }
  const kindLabel = pending.kind === 'discover' ? 'Discover'
    : pending.kind === 'cascade' ? 'Cascade'
    : pending.kind === 'madness' ? 'Madness'
    : pending.kind === 'landcycling' ? 'Landcycling'
    : 'Library inspection'
  return {
    code: 'pending_seat_choice',
    action: 'general',
    reason: `${playerNameOf(seats, pending.seatId)} must finish resolving ${kindLabel} before other actions can be taken.`,
    crHint: '117.1',
  }
}

function findStaticLockSources(seats, turnState, actorSeatId, cardName = null, cardTypeLine = null, cardZone = null) {
  const blockers = []
  let statics = null
  try {
    statics = getPlayerStatics(seats, turnState, actorSeatId)
  } catch {
    return blockers
  }
  if (!statics) return blockers

  const spellsCast = turnState?.spellCastCountsBySeatThisTurn?.[actorSeatId]
    ?? (Array.isArray(turnState?.spellsCastThisTurn)
      ? turnState.spellsCastThisTurn.filter((entry) => entry?.seatId === actorSeatId).length
      : 0)
  if (Number.isInteger(statics.spellsEachTurnLimit) && spellsCast >= statics.spellsEachTurnLimit) {
    const lockSource = findBattlefieldPermanent(seats, (perm) =>
      getCardRuleDefinition(perm)?.playerStatics?.some((entry) =>
        Number.isSafeInteger(entry.spellsEachTurnLimit) || Number.isSafeInteger(entry.noncreatureSpellsEachTurnLimit)) === true
      || /can't cast more than|each player can't cast more than/i.test(perm.oracle_text ?? ''),
    turnState)
    blockers.push({
      code: 'spell_limit_reached',
      action: 'cast',
      reason: `You have already cast ${spellsCast} spell(s) this turn, and an effect limits you to ${statics.spellsEachTurnLimit} spell(s) per turn.`,
      ...(lockSource ? { sourceCardId: lockSource.id, sourceName: lockSource.name } : {}),
      details: { spellsCastThisTurn: spellsCast, limit: statics.spellsEachTurnLimit },
      crHint: '101.2',
    })
  }

  if (statics.castOnlyAsSorcery && !isSorcerySpeedWindow(turnState, actorSeatId)) {
    const lockSource = findBattlefieldPermanent(seats, (perm) =>
      getCardRuleDefinition(perm)?.playerStatics?.some((entry) =>
        entry.castOnlyAsSorcery === true || entry.cantCast !== undefined) === true,
    turnState)
    blockers.push({
      code: 'cast_only_as_sorcery',
      action: 'cast',
      reason: 'An effect currently restricts you to casting spells only any time you could cast a sorcery.',
      ...(lockSource ? { sourceCardId: lockSource.id, sourceName: lockSource.name } : {}),
      crHint: '307.5',
    })
  }

  if (cardName) {
    for (const seat of seats ?? []) {
      for (const perm of seat.battlefieldCards ?? []) {
        if (perm.isFlipped) continue
        if (hasLostAllAbilities(perm, seats, turnState)) continue
        const chosenName = perm.namedCard ?? perm.chosenCardName
        if (typeof chosenName === 'string' && chosenName.toLowerCase() === cardName.toLowerCase()) {
          const restrictsNamed = cardHasRule(perm, 'prohibitsNonManaActivatedAbilitiesOfChosenName', seats, turnState) === true
            || cardHasRule(perm, 'prohibitsActivatedAbilitiesOfChosenName', seats, turnState) === true
            || getCardRuleDefinition(perm)?.playerStatics?.some((entry) => entry.cantActivate?.sourceChosenName === true) === true
          if (restrictsNamed) {
            blockers.push({
              code: 'named_card_activation_lock',
              action: 'activate',
              reason: `${perm.name} is on the battlefield naming "${chosenName}", which restricts activating its abilities.`,
              sourceCardId: perm.id,
              sourceName: perm.name,
              details: { namedCard: chosenName },
              crHint: '602.5',
            })
          }
        }
      }
    }
  }

  // Highlight other notable global table locks affecting casting/activation when relevant to the focused card
  const nonHandLock = findBattlefieldPermanent(seats, (perm, seat) =>
    seat.id !== actorSeatId
    && getCardRuleDefinition(perm)?.cantCastFromZones?.some((entry) =>
      entry.opponentsOnly === true && Array.isArray(entry.zones) && entry.zones.length > 0) === true,
  turnState)
  if (nonHandLock && (!cardZone || cardZone !== 'hand')) {
    blockers.push({
      code: 'non_hand_cast_lock',
      action: 'cast',
      reason: `${nonHandLock.name} prevents opponents from casting spells from anywhere other than their hands.`,
      sourceCardId: nonHandLock.id,
      sourceName: nonHandLock.name,
      crHint: '101.2',
    })
  }
  const artifactLock = findBattlefieldPermanent(seats, (perm) =>
    cardHasRule(perm, 'prohibitsActivatedAbilitiesOfArtifacts', seats, turnState) === true
    || getCardRuleDefinition(perm)?.playerStatics?.some((entry) =>
      Array.isArray(entry.cantActivate?.types) && entry.cantActivate.types.includes('Artifact')) === true,
  turnState)
  if (artifactLock && (!cardTypeLine || /\bArtifact\b/i.test(cardTypeLine))) {
    blockers.push({
      code: 'artifact_activation_lock',
      action: 'activate',
      reason: `${artifactLock.name} prevents activated abilities of artifacts from being activated.`,
      sourceCardId: artifactLock.id,
      sourceName: artifactLock.name,
      crHint: '602.5',
    })
  }

  return blockers
}

function findBattlefieldPermanent(seats, predicate, turnState = null) {
  for (const seat of seats ?? []) {
    for (const perm of seat.battlefieldCards ?? []) {
      if (perm.isFlipped) continue
      if (hasLostAllAbilities(perm, seats, turnState)) continue
      if (predicate(perm, seat)) {
        return { id: perm.id, name: perm.name, controllerSeatId: seat.id }
      }
    }
  }
  return null
}

function inferCrHintFromError(errorMessage) {
  const msg = String(errorMessage ?? '').toLowerCase()
  if (/priority/.test(msg)) return '117.1'
  if (/sorcery|main phase|stack is empty/.test(msg)) return '307.1'
  if (/summoning sickness|continuous control/.test(msg)) return '302.6'
  if (/mana|enough mana/.test(msg)) return '601.2h'
  if (/target|hexproof/.test(msg)) return '115.1'
  if (/shroud/.test(msg)) return '702.18a'
  if (/protection/.test(msg)) return '702.16b'
  if (/flying|reach/.test(msg)) return '702.9b'
  if (/menace/.test(msg)) return '702.111b'
  if (/defender/.test(msg)) return '702.3b'
  if (/already tapped|untapped/.test(msg)) return '701.21a'
  if (/total power|legendary creatures|twenty or fewer|7 damage|no cards in hand/.test(msg)) return '702.75a'
  if (/lost all abilities|abilities/.test(msg)) return '613.1f'
  if (/loyalty|once.*turn/.test(msg)) return '606.3'
  if (/pithing needle|named/.test(msg)) return '602.5'
  if (/land.*turn|already played a land/.test(msg)) return '305.2'
  return undefined
}

function probeBattlefieldLandAbilities(clonedSeats, clonedTurnState, actorSeatId, card) {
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

    // Dry-run activateLandAbility on an isolated clone
    const testSeats = structuredClone(clonedSeats)
    const testTurn = structuredClone(clonedTurnState)
    try {
      const res = activateLandAbility(testSeats, testTurn, actorSeatId, card.id, index)
      if (res?.ok) {
        legalActions.push({ action: `activate_ability_${index}`, label })
      } else if (res?.error) {
        // Distinguish "needs target/choice input" from true legality blocks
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

function probeKeywordAbilities(clonedSeats, clonedTurnState, actorSeatId, card, zone) {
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
    const testSeats = structuredClone(clonedSeats)
    const testTurn = structuredClone(clonedTurnState)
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

function probeSpellCast(clonedSeats, clonedTurnState, actorSeatId, card) {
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

  // Mana affordability check (gives concrete shortfall detail)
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
    const testSeats = structuredClone(clonedSeats)
    const testTurn = structuredClone(clonedTurnState)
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

function probeCombat(clonedSeats, clonedTurnState, actorSeatId, card, defenderSeatId, targetCardId) {
  const blockers = []
  const legalActions = []

  const derived = deriveCardCharacteristics(card, clonedTurnState.continuousEffects ?? [], clonedSeats, clonedTurnState)
  if (!isCardCreature(card, derived)) {
    return { blockers, legalActions }
  }

  // Attacking check (if active player or explicitly asked)
  const opponents = clonedSeats.filter((s) => s.id !== actorSeatId && !s.isEliminated)
  const targetDefender = defenderSeatId
    ? opponents.find((s) => s.id === defenderSeatId)
    : opponents[0]

  const actorSeat = clonedSeats.find((s) => s.id === actorSeatId) ?? null
  if (targetDefender && actorSeat && (clonedTurnState.activeSeatId === actorSeatId || clonedTurnState.step === 'declareAttackers')) {
    const isSick = hasSummoningSickness(card, clonedTurnState, derived)
    if (hasCardKeyword(card, 'Defender', derived)) {
      blockers.push({
        code: 'attack_defender',
        action: 'attack',
        reason: `${card.name} has defender and cannot attack.`,
        crHint: '702.3b',
      })
    } else if (isSick) {
      blockers.push({
        code: 'summoning_sickness',
        action: 'attack',
        reason: `${card.name} has summoning sickness (it has not been continuously controlled since the start of your most recent turn) and does not have haste.`,
        crHint: '302.6',
      })
    }
    const restrictionErr = attackDeclarationRestrictionError(
      clonedSeats,
      clonedTurnState,
      actorSeatId,
      { seat: actorSeat, card },
      targetDefender,
      null,
      derived,
      [],
    )
    if (restrictionErr) {
      blockers.push({
        code: 'attack_restriction',
        action: 'attack',
        reason: restrictionErr,
        crHint: inferCrHintFromError(restrictionErr) ?? '508.1d',
      })
    } else if (clonedTurnState.step === 'declareAttackers') {
      const testSeats = structuredClone(clonedSeats)
      const testTurn = structuredClone(clonedTurnState)
      const res = declareAttacker(testSeats, testTurn, actorSeatId, card.id, targetDefender.id)
      if (res?.ok) {
        legalActions.push({ action: 'attack', label: `Attack ${playerNameOf(clonedSeats, targetDefender.id)}` })
      } else if (res?.error) {
        blockers.push({
          code: 'attack_rejected',
          action: 'attack',
          reason: res.error,
          crHint: inferCrHintFromError(res.error) ?? '508.1',
        })
      }
    }
  }

  // Blocking check (if combat has attackers and actor is defending)
  const attackers = Array.isArray(clonedTurnState.attackers) && clonedTurnState.attackers.length > 0
    ? clonedTurnState.attackers
    : (clonedTurnState.combat?.attackers ?? [])
  if (attackers.length > 0 && clonedTurnState.activeSeatId !== actorSeatId) {
    const defenderSeat = clonedSeats.find((s) => s.id === actorSeatId)
    const relevantAttackers = targetCardId
      ? attackers.filter((a) => (a.cardId ?? a.attackerCardId) === targetCardId)
      : attackers.filter((a) => a.defenderSeatId === actorSeatId)
    for (const atkEntry of relevantAttackers) {
      const atkId = atkEntry.cardId ?? atkEntry.attackerCardId
      const atkSeat = clonedSeats.find((s) => s.id === clonedTurnState.activeSeatId)
      const attackerCard = (atkSeat?.battlefieldCards ?? []).find((c) => c.id === atkId)
      if (!attackerCard || !defenderSeat) continue
      const atkDerived = deriveCardCharacteristics(attackerCard, clonedTurnState.continuousEffects ?? [], clonedSeats, clonedTurnState)
      const canBlock = canBlockAttacker(clonedSeats, clonedTurnState, card, attackerCard, defenderSeat)
      if (canBlock) {
        legalActions.push({ action: 'block', label: `Block ${attackerCard.name}` })
      } else {
        const blockErr = blockDeclarationRestrictionError(
          clonedSeats,
          clonedTurnState,
          actorSeatId,
          { seat: defenderSeat, card },
          { seat: atkSeat, card: attackerCard },
          derived,
          atkDerived,
          [],
          { legalityOnly: true },
        )
        let reason = blockErr
        if (!reason && clonedTurnState.step === 'declareBlockers') {
          const testSeats = structuredClone(clonedSeats)
          const testTurn = structuredClone(clonedTurnState)
          const res = declareBlocker(testSeats, testTurn, actorSeatId, card.id, attackerCard.id, { probe: true })
          reason = res?.ok ? null : res?.error
        }
        if (!reason) {
          // Explain common evasion reasons when canBlockAttacker returned false
          const atkKws = (atkDerived.keywords ?? []).map((k) => String(k).toLowerCase())
          const blkKws = (derived.keywords ?? []).map((k) => String(k).toLowerCase())
          if ((card.rotation ?? 0) !== 0) reason = `${card.name} is tapped and cannot block.`
          else if (atkKws.includes('flying') && !blkKws.includes('flying') && !blkKws.includes('reach')) {
            reason = `${attackerCard.name} has flying; ${card.name} has neither flying nor reach.`
          } else {
            reason = `${card.name} cannot legally block ${attackerCard.name} due to evasion, protection, or a blocking restriction.`
          }
        }
        blockers.push({
          code: 'block_illegal',
          action: 'block',
          reason,
          details: { attackerCardId: attackerCard.id, attackerName: attackerCard.name },
          crHint: inferCrHintFromError(reason) ?? '509.1b',
        })
      }
    }
  }

  return { blockers, legalActions }
}

export function probeJudgeAction({
  seats = [],
  turnState = {},
  viewerSeatId = null,
  cardId = null,
  actionType = 'auto',
  targetCardId = null,
  defenderSeatId = null,
} = {}) {
  const publicOnly = isPublicScope(viewerSeatId)
  const clonedSeats = structuredClone(seats)
  const clonedTurnState = structuredClone(turnState)

  let located = null
  if (cardId) {
    located = findCardInGame(clonedSeats, clonedTurnState, cardId)
    if (!located) {
      return { ok: false, error: `No card with id "${cardId}" was found on the table.` }
    }
    const access = canViewerSeeLocatedCard(clonedSeats, clonedTurnState, viewerSeatId, located)
    if (!access.visible) {
      return {
        ok: false,
        scope: publicOnly ? 'public' : 'private',
        error: access.reason,
      }
    }
  }

  // Determine which seat we are probing for:
  // - In Private mode: always the viewer's seat (or card's owner if inspecting an opponent's public card).
  // - In Public mode: the located card's controller, or the active/priority seat for general queries.
  const actorSeatId = !publicOnly
    ? (located?.seat?.id ?? viewerSeatId)
    : (located?.seat?.id ?? clonedTurnState.prioritySeatId ?? clonedTurnState.activeSeatId ?? null)

  const blockers = []
  const legalActions = []

  if (clonedTurnState.rulesEnabled === false) {
    blockers.push({
      code: 'rules_disabled',
      action: 'general',
      reason: 'Automated rules enforcement is currently turned off at this table (manual tabletop mode).',
    })
  }

  const actorSeat = clonedSeats.find((s) => s.id === actorSeatId) ?? null
  if (actorSeat?.isEliminated) {
    blockers.push({
      code: 'seat_eliminated',
      action: 'general',
      reason: `${playerNameOf(clonedSeats, actorSeatId)} has already lost the game.`,
      crHint: '104.3',
    })
  }

  const pendingBlocker = findPendingChoiceBlocker(clonedSeats, clonedTurnState, actorSeatId)
  if (pendingBlocker) blockers.push(pendingBlocker)

  if (actorSeatId && clonedTurnState.prioritySeatId && clonedTurnState.prioritySeatId !== actorSeatId) {
    blockers.push({
      code: 'no_priority',
      action: 'general',
      reason: `${playerNameOf(clonedSeats, actorSeatId)} does not currently have priority (${playerNameOf(clonedSeats, clonedTurnState.prioritySeatId)} has priority).`,
      details: { prioritySeatId: clonedTurnState.prioritySeatId, priorityPlayerName: playerNameOf(clonedSeats, clonedTurnState.prioritySeatId) },
      crHint: '117.1',
    })
  }

  if (actorSeatId) {
    const derivedTypeLine = located?.card && located.zone === 'battlefield'
      ? deriveCardCharacteristics(located.card, clonedTurnState.continuousEffects ?? [], clonedSeats, clonedTurnState).typeLine
      : located?.card?.type_line ?? null
    blockers.push(...findStaticLockSources(clonedSeats, clonedTurnState, actorSeatId, located?.card?.name ?? null, derivedTypeLine, located?.zone ?? null))
  }

  if (located?.card && actorSeatId) {
    const { card, zone } = located
    if (zone === 'battlefield' && (actionType === 'auto' || actionType === 'activate')) {
      const landProbe = probeBattlefieldLandAbilities(clonedSeats, clonedTurnState, actorSeatId, card)
      blockers.push(...landProbe.blockers)
      legalActions.push(...landProbe.legalActions)
    }
    if (actionType === 'auto' || actionType === 'activate' || actionType === 'keyword') {
      const kwProbe = probeKeywordAbilities(clonedSeats, clonedTurnState, actorSeatId, card, zone)
      blockers.push(...kwProbe.blockers)
      legalActions.push(...kwProbe.legalActions)
    }
    if ((zone === 'hand' || zone === 'commander' || zone === 'exile' || zone === 'graveyard')
      && (actionType === 'auto' || actionType === 'cast' || actionType === 'play_land')) {
      const castProbe = probeSpellCast(clonedSeats, clonedTurnState, actorSeatId, card)
      blockers.push(...castProbe.blockers)
      legalActions.push(...castProbe.legalActions)
    }
    if (zone === 'battlefield' && (actionType === 'auto' || actionType === 'attack' || actionType === 'block' || actionType === 'combat')) {
      const combatProbe = probeCombat(clonedSeats, clonedTurnState, actorSeatId, card, defenderSeatId, targetCardId)
      blockers.push(...combatProbe.blockers)
      legalActions.push(...combatProbe.legalActions)
    }
  }

  // Deduplicate identical reason strings
  const seenReasons = new Set()
  const uniqueBlockers = blockers.filter((b) => {
    const key = `${b.action}:${b.reason}`
    if (seenReasons.has(key)) return false
    seenReasons.add(key)
    return true
  })

  return {
    ok: true,
    scope: publicOnly ? 'public' : 'private',
    actorSeatId,
    actorPlayerName: playerNameOf(clonedSeats, actorSeatId),
    ...(located?.card ? { cardId: located.card.id, cardName: located.card.name, zone: located.zone } : {}),
    turn: {
      turnNumber: clonedTurnState.turnNumber ?? 1,
      activeSeatId: clonedTurnState.activeSeatId ?? null,
      step: clonedTurnState.step ?? null,
      prioritySeatId: clonedTurnState.prioritySeatId ?? null,
      stackSize: clonedTurnState.stack?.length ?? 0,
    },
    legal: uniqueBlockers.length === 0,
    legalActions,
    blockers: uniqueBlockers,
  }
}
