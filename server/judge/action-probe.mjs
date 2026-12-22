// Read-only, dry-run rules-engine action prober for the Rules Judge Bot.
// Always runs on a symbol-preserving deep clone (`cloneWithSymbols`) of `(seats, turnState)`
// so live game state is never mutated and all Symbol-keyed turn/game trackers survive.

import { cardHasRule, getCardRuleDefinition, getPlayerStatics } from '../card-rules.mjs'
import { deriveCardCharacteristics, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { getPendingInteraction } from '../rules-state/pending-interaction.mjs'
import { isSorcerySpeedWindow } from '../rules-state/serialized-action-helpers.mjs'
import {
  probeBattlefieldLandAbilities,
  probeKeywordAbilities,
  probeSpellCast,
} from './probes/cast-and-ability-probe.mjs'
import { probeCombat } from './probes/combat-probe.mjs'
import {
  canViewerSeeLocatedCard,
  findCardInGame,
  HIDDEN_OR_NOT_FOUND_REASON,
  isPublicScope,
} from './visibility.mjs'

import { cloneWithSymbols } from '../util/clone-with-symbols.mjs'

export { cloneWithSymbols }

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

export function inferCrHintFromError(errorMessage) {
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
  const scopeLabel = publicOnly ? 'public' : 'private'
  const clonedSeats = cloneWithSymbols(seats)
  const clonedTurnState = cloneWithSymbols(turnState)

  let located = null
  if (cardId) {
    located = findCardInGame(clonedSeats, clonedTurnState, cardId)
    if (!located) {
      return {
        ok: false,
        scope: scopeLabel,
        error: HIDDEN_OR_NOT_FOUND_REASON,
      }
    }
    const access = canViewerSeeLocatedCard(clonedSeats, clonedTurnState, viewerSeatId, located)
    if (!access.visible) {
      return {
        ok: false,
        scope: scopeLabel,
        error: access.reason,
      }
    }
  }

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

  const probeHelpers = {
    viewerSeatId,
    cloneState: cloneWithSymbols,
    inferCrHintFromError,
    playerNameOf,
  }

  if (located?.card && actorSeatId) {
    const { card, zone } = located
    if (zone === 'battlefield' && (actionType === 'auto' || actionType === 'activate')) {
      const landProbe = probeBattlefieldLandAbilities(clonedSeats, clonedTurnState, actorSeatId, card, probeHelpers)
      blockers.push(...landProbe.blockers)
      legalActions.push(...landProbe.legalActions)
    }
    if (actionType === 'auto' || actionType === 'activate' || actionType === 'keyword') {
      const kwProbe = probeKeywordAbilities(clonedSeats, clonedTurnState, actorSeatId, card, zone, probeHelpers)
      blockers.push(...kwProbe.blockers)
      legalActions.push(...kwProbe.legalActions)
    }
    if ((zone === 'hand' || zone === 'commander' || zone === 'exile' || zone === 'graveyard' || zone === 'libraryTop')
      && (actionType === 'auto' || actionType === 'cast' || actionType === 'play_land')) {
      const castProbe = probeSpellCast(clonedSeats, clonedTurnState, actorSeatId, card, probeHelpers)
      blockers.push(...castProbe.blockers)
      legalActions.push(...castProbe.legalActions)
    }
    if (zone === 'battlefield' && (actionType === 'auto' || actionType === 'attack' || actionType === 'block' || actionType === 'combat')) {
      const combatProbe = probeCombat(clonedSeats, clonedTurnState, actorSeatId, card, defenderSeatId, targetCardId, probeHelpers)
      blockers.push(...combatProbe.blockers)
      legalActions.push(...combatProbe.legalActions)
    }
  }

  const seenReasons = new Set()
  const uniqueBlockers = blockers.filter((b) => {
    const key = `${b.action}:${b.reason}`
    if (seenReasons.has(key)) return false
    seenReasons.add(key)
    return true
  })

  return {
    ok: true,
    scope: scopeLabel,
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
