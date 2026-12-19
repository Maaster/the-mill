import { diesReplacementDetail, exilesInsteadOfDying, leavesBattlefieldToExile } from '../engine/zone-replacements.mjs'
import {
  buildGraveyardReplacementChoice,
  collectGraveyardEntryCandidates,
  formatReplacementDestination,
} from './graveyard-moves.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import { randomInt } from '../engine/random.mjs'
import { addPlayerEffect, hasPlayerEffect } from './player-effects.mjs'
import { drawCard } from '../table/library-actions.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getLandRulesDefinition,
  getKeywordValue,
  getPartyMemberCount,
  hasKeyword,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import {
  cardHasRule,
  getCardDamagePreventionDefinition,
  getCardEquipAbility,
} from '../card-rules.mjs'
import { getCounterAmount } from './rules-counters.mjs'
import { computeAdditionalPlusOneCounters } from './counter-replacement-core.mjs'
import { clearExileState } from '../engine/exile-and-escape-helpers.mjs'
import { matchesReplacement, replacementEffectsCommute } from './event-matchers.mjs'

function normalizeDiesCandidateId(rawId, seenIds) {
  let id = String(rawId ?? 'dies').slice(0, 64)
  if (!seenIds.has(id)) {
    seenIds.add(id)
    return id
  }
  let suffix = 2
  while (seenIds.has(`${id.slice(0, 58)}:${suffix}`)) suffix += 1
  id = `${id.slice(0, 58)}:${suffix}`
  seenIds.add(id)
  return id
}

// Collect all matching dies + graveyard-entry replacement candidates for `card`
// dying on the battlefield (used by CR 616.1 ordering in destroy, sacrifice, and SBA).
export function collectDyingCreatureReplacements(seats, turnState, card, seat) {
  if (!Array.isArray(seats) || !card || !seat) return []
  const candidates = []
  const seenIds = new Set()
  if (getCounterAmount(card, 'finality') > 0) {
    candidates.push({
      id: normalizeDiesCandidateId(`dies:finality:${card.id}`, seenIds),
      kind: 'dies',
      name: 'Finality counter (exile)',
      selfReplacement: false,
      destination: 'exile',
      diesInfo: { destination: 'exile', replacedBy: { finality: true } },
    })
  }
  if (exilesInsteadOfDying(card, seats, turnState)) {
    candidates.push({
      id: normalizeDiesCandidateId(`dies:exiles-instead:${card.id}`, seenIds),
      kind: 'dies',
      name: `${card.name ?? 'Creature'} (exile instead of dying)`.slice(0, 200),
      selfReplacement: false,
      destination: 'exile',
      diesInfo: { destination: 'exile', replacedBy: { diesExiled: true } },
    })
  }
  if (card.unearthThisTurn === true || leavesBattlefieldToExile(card, seats, turnState)) {
    candidates.push({
      id: normalizeDiesCandidateId(`dies:leave-exile:${card.id}`, seenIds),
      kind: 'dies',
      name: `${card.name ?? 'Creature'} (exile instead of leaving)`.slice(0, 200),
      selfReplacement: false,
      destination: 'exile',
      diesInfo: { destination: 'exile', replacedBy: { leaveExile: true } },
    })
  }
  if ((Number.isSafeInteger(card.exileIfWouldDieUntilTurn) && card.exileIfWouldDieUntilTurn === turnState?.turnNumber)
    || (Number.isSafeInteger(card.runeswordExileIfDiesUntilTurnNumber) && card.runeswordExileIfDiesUntilTurnNumber === turnState?.turnNumber)) {
    candidates.push({
      id: normalizeDiesCandidateId(`dies:exile-until-turn:${card.id}`, seenIds),
      kind: 'dies',
      name: 'Exile instead of dying this turn (exile)',
      selfReplacement: false,
      destination: 'exile',
      diesInfo: { destination: 'exile', replacedBy: { exileIfWouldDie: true } },
    })
  }
  if (cardHasRule(card, 'firestormPhoenixDiesReplacement', seats, turnState) === true && !hasLostAllAbilities(card, seats, turnState)) {
    candidates.push({
      id: normalizeDiesCandidateId(`dies:firestorm-phoenix:${card.id}`, seenIds),
      kind: 'dies',
      name: `${card.name ?? 'Firestorm Phoenix'} (hand)`.slice(0, 200),
      selfReplacement: false,
      destination: 'hand',
      diesInfo: { destination: 'hand', replacedBy: { firestormPhoenix: true } },
    })
  }
  const diesEvent = { type: 'dies', targetCardId: card.id, targetSeatId: seat.id, object: { card, seat } }
  for (const effect of turnState?.replacementEffects ?? []) {
    if (effect.eventType !== 'dies' || effect.operation?.type !== 'moveInstead' || !effect.operation?.to) continue
    if (!matchesReplacement(effect, diesEvent, seats, turnState)) continue
    const sourceName = findBattlefieldCard(seats, effect.sourceCardId)?.card?.name
      ?? effect.sourceCardSnapshot?.name ?? 'Replacement effect'
    const detail = diesReplacementDetail(effect)
    const extraLabel = detail.hasProgram === true
      ? ' + effect'
      : detail.counters
        ? ' + counter'
        : ''
    candidates.push({
      id: normalizeDiesCandidateId(effect.id ?? `dies:effect:${effect.sourceCardId ?? 'x'}`, seenIds),
      kind: 'dies',
      name: `${sourceName} (${formatReplacementDestination(effect.operation.to)}${extraLabel})`.slice(0, 200),
      selfReplacement: effect.selfReplacement === true,
      destination: effect.operation.to,
      diesInfo: { destination: effect.operation.to, replacedBy: detail },
    })
  }
  if (card.isToken !== true) {
    for (const candidate of seats) {
      if (candidate.id === seat.id) continue
      for (const permanent of candidate.battlefieldCards ?? []) {
        if (cardHasRule(permanent, 'exilesOpponentNontokenCreaturesWithLifeGain') !== true) continue
        candidates.push({
          id: normalizeDiesCandidateId(`dies:darkness-crystal:${permanent.id}`, seenIds),
          kind: 'dies',
          name: `${permanent.name ?? 'The Darkness Crystal'} (exile + gain 2 life)`.slice(0, 200),
          selfReplacement: false,
          destination: 'exile',
          darknessCrystal: true,
          darknessCrystalSeatId: candidate.id,
          darknessCrystalSourceId: permanent.id,
          diesInfo: {
            destination: 'exile',
            replacedBy: { linkToSource: true, sourceCardId: permanent.id, darknessCrystalSeatId: candidate.id },
          },
        })
      }
    }
  }
  for (const stoneController of seats) {
    if (stoneController.id === seat.id) continue
    for (const permanent of stoneController.battlefieldCards ?? []) {
      if (cardHasRule(permanent, 'exilesOpponentCreaturesInsteadOfDying', seats, turnState) !== true) continue
      candidates.push({
        id: normalizeDiesCandidateId(`dies:stone-of-erech:${permanent.id}`, seenIds),
        kind: 'dies',
        name: 'Stone of Erech (exile)',
        selfReplacement: false,
        destination: 'exile',
        stoneOfErech: true,
        diesInfo: { destination: 'exile' },
      })
    }
  }
  for (const gyCandidate of collectGraveyardEntryCandidates(seats, turnState, card, 'battlefield')) {
    candidates.push({
      ...gyCandidate,
      id: normalizeDiesCandidateId(gyCandidate.id, seenIds),
    })
  }
  return candidates
}

export function dyingCreatureReplacementChoice(seats, turnState, card, seat) {
  const candidates = collectDyingCreatureReplacements(seats, turnState, card, seat)
  return buildGraveyardReplacementChoice(seats, card, 'battlefield', candidates, { seat })
}

export function findPendingReplacementDecision(seats, turnState, event, transformed, applicable, options) {
  if (options.allowDecision === true && transformed.type === 'damage' && (transformed.amount ?? 0) > 0) {
    const decided = new Set(options.replacementOrder ?? [])
    for (const effect of applicable) {
      if (effect.operation?.type === 'optionalRedirectSeat') {
        if (decided.has(effect.id) || decided.has(`__decline__:${effect.id}`)) continue
        if (transformed.cantBeRedirected === true) continue
        const controllerSeat = seats.find((seat) => seat.id === effect.controllerSeatId && !seat.isEliminated)
        if (controllerSeat) {
          const source = findBattlefieldCard(seats, effect.sourceCardId)?.card
          return {
            chooserSeatId: controllerSeat.id,
            event: structuredClone(event),
            optionalEffectId: effect.id,
            decision: {
              type: 'yesNo',
              chooserSeatId: controllerSeat.id,
              prompt: `${source?.name ?? 'Blood of the Martyr'}: Have the ${transformed.amount} damage dealt to you instead?`,
              yesLabel: 'Redirect damage to you',
              noLabel: 'Decline',
            },
            options: [],
          }
        }
        continue
      }
      if (effect.operation?.type !== 'optionalPreventBySubtypeCount') continue
      if (decided.has(effect.id) || decided.has(`__decline__:${effect.id}`)) continue
      const controllerSeat = seats.find((seat) => seat.id === effect.controllerSeatId && !seat.isEliminated)
      const count = (controllerSeat?.battlefieldCards ?? []).filter((card) => {
        if (card.isPhasedOut === true) return false
        const typeLine = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? ''
        return new RegExp(`\\b${effect.operation.subtype}\\b`, 'i').test(typeLine)
      }).length
      if (count > 0 && controllerSeat) {
        const source = findBattlefieldCard(seats, effect.sourceCardId)?.card
        const preventMax = Math.min(count, transformed.amount)
        return {
          chooserSeatId: controllerSeat.id,
          event: structuredClone(event),
          optionalEffectId: effect.id,
          decision: {
            type: 'yesNo',
            chooserSeatId: controllerSeat.id,
            prompt: `${source?.name ?? 'Prevent damage'}: Prevent ${preventMax} of the ${transformed.amount} damage?`,
            yesLabel: `Prevent ${preventMax} damage`,
            noLabel: 'Do not prevent',
          },
          options: [],
        }
      }
    }
  }
  const decided = new Set(options.replacementOrder ?? [])
  const orderedCandidates = applicable.filter((effect) =>
    effect.selfReplacement !== true && !decided.has(`__decline__:${effect.id}`))
  const needsChoice = orderedCandidates.some((effect, index) => orderedCandidates.slice(index + 1)
    .some((other) => !replacementEffectsCommute(effect, other)))
  const hasOrderForAll = Array.isArray(options.replacementOrder)
    && orderedCandidates.every((effect) => decided.has(effect.id))
  if (options.allowDecision === true && !hasOrderForAll && needsChoice) {
    const affectedSeatId = event.targetSeatId ?? event.seatId
      ?? (typeof event.targetCardId === 'string' ? findBattlefieldCard(seats, event.targetCardId)?.seat.id : undefined)
    const chooserSeatId = seats.find((seat) => seat.id === affectedSeatId && !seat.isEliminated)?.id
    if (Number.isSafeInteger(chooserSeatId)) {
      return {
        chooserSeatId,
        event: structuredClone(event),
        options: orderedCandidates.map((effect) => {
          const source = findBattlefieldCard(seats, effect.sourceCardId)?.card
          return { id: effect.id, name: `${source?.name ?? 'Replacement effect'} (${effect.operation?.type ?? 'effect'})` }
        }),
      }
    }
  }
  return null
}

export function applyDrawReplacementOperation(seats, turnState, effect, operation, transformed, sideEffectEvents) {
  if (operation.type === 'ubaMaskDraw') {
    if (transformed.type !== 'draw' || !Number.isSafeInteger(transformed.targetSeatId)) return false
    const targetSeat = seats.find((seat) => seat.id === transformed.targetSeatId && !seat.isEliminated)
    if (!targetSeat) return false
    const replacedDraws = Math.max(0, transformed.amount ?? 0)
    for (let index = 0; index < replacedDraws; index += 1) {
      const draw = drawCard(targetSeat)
      if (!draw.ok) {
        if (draw.error === 'Your library is empty.') targetSeat.pendingLossReason = 'draw'
        continue
      }
      const card = targetSeat.handCards.pop()
      if (!card) continue
      card.faceUp = true
      card.ubaMaskPermissionTurnNumber = turnState.turnNumber
      targetSeat.exileCards ??= []
      targetSeat.exileCards.push(card)
      targetSeat.exileCount = targetSeat.exileCards.length
    }
    transformed.amount = 0
    return true
  }
  if (operation.type === 'drawFromMangaraTome') {
    if (transformed.type !== 'draw' || !Number.isSafeInteger(transformed.targetSeatId)) return false
    const source = findBattlefieldCard(seats, effect.sourceCardId)?.card
    if (!source) return false
    const linkedExileIds = seats.flatMap((seat) => seat.exileCards ?? [])
      .filter((card) => card.exiledWithCardId === source.id && card.faceDown === true)
      .map((card) => card.id)
    const pile = Array.isArray(source.mangaraTomeExilePileCardIds)
      ? source.mangaraTomeExilePileCardIds.filter((cardId) => linkedExileIds.includes(cardId))
      : []
    if (pile.length === 0 && linkedExileIds.length > 0) {
      pile.push(...linkedExileIds)
      for (let index = pile.length - 1; index > 0; index -= 1) {
        const swapIndex = randomInt(index + 1)
        ;[pile[index], pile[swapIndex]] = [pile[swapIndex], pile[index]]
      }
    }
    source.mangaraTomeExilePileCardIds = pile
    const cardId = pile.pop()
    const owner = seats.find((seat) => (seat.exileCards ?? []).some((card) => card.id === cardId))
    const cardIndex = owner?.exileCards.findIndex((card) => card.id === cardId) ?? -1
    const card = cardIndex >= 0 ? owner.exileCards[cardIndex] : null
    const recipient = seats.find((seat) => seat.id === transformed.targetSeatId && !seat.isEliminated)
    if (!card || !owner || !recipient) return false
    owner.exileCards.splice(cardIndex, 1)
    owner.exileCount = owner.exileCards.length
    recipient.handCards ??= []
    recipient.handCards.push(card)
    recipient.handCount = recipient.handCards.length
    clearExileState(card)
    transformed.amount = Math.max(0, (transformed.amount ?? 0) - 1)
    sideEffectEvents.push({ type: 'mangara-tome-card-returned', seatId: recipient.id,
      cardId: card.id, sourceCardId: source.id })
    return true
  }
  if (operation.type === 'doubleDrawExceptFirstDrawStep') {
    // Every draw except the first one in the player's own draw step.
    if (transformed.type !== 'draw') return false
    const inOwnDrawStep = turnState.step === 'draw' && transformed.targetSeatId === turnState.activeSeatId
    const alreadyDrew = hasPlayerEffect(turnState, 'drewInDrawStep', transformed.targetSeatId)
    if (!inOwnDrawStep || alreadyDrew) transformed.amount = Math.min(100, (transformed.amount ?? 0) * 2)
    else if ((transformed.amount ?? 0) > 0) {
      transformed.amount = Math.min(100, transformed.amount * 2 - 1)
      addPlayerEffect(turnState, { kind: 'drewInDrawStep', seatId: transformed.targetSeatId, expires: 'endOfTurn' })
    }
    return true
  }
  return false
}

export function applyTokenReplacementOperation(effect, operation, transformed) {
  if (operation.type === 'replaceToken' && operation.token) {
    if (transformed.type !== 'token-creation') return false
    transformed.token = structuredClone(operation.token)
    transformed.tokenTypeLine = operation.token.typeLine ?? ''
    return true
  }
  if (operation.type === 'addBonusToken' && operation.token) {
    if (transformed.type !== 'token-creation') return false
    const bonusAmount = operation.amount === 'createdCount'
      ? Math.max(0, transformed.amount ?? 0)
      : (Number.isSafeInteger(operation.amount) ? operation.amount : 1)
    transformed.bonusTokens = [...(transformed.bonusTokens ?? []),
      { token: structuredClone(operation.token), amount: bonusAmount,
        sourceEffectId: effect.id }]
    return true
  }
  if (operation.type === 'oneOfEachToken' && Array.isArray(operation.tokens)) {
    // A14 (Academy Manufactor): each token of the listed kinds about to be created (the event's and the bonus tokens other
    // replacements added to it) becomes one of each kind; the count is the number of such tokens.
    if (transformed.type !== 'token-creation') return false
    const kindOf = (token) => operation.tokens.find((kind) => {
      const subtypes = String(token?.typeLine ?? token?.type_line ?? '').split(/\s+[—-]\s+/, 2)[1]?.split(/\s+/) ?? []
      return subtypes.includes(kind.name)
    })
    const mainKind = kindOf(transformed.token ?? { typeLine: transformed.tokenTypeLine })
    const bonuses = transformed.bonusTokens ?? []
    const total = (mainKind ? Math.max(0, transformed.amount ?? 0) : 0)
      + bonuses.filter((bonus) => kindOf(bonus.token)).reduce((sum, bonus) => sum + Math.max(0, bonus.amount ?? 0), 0)
    if (total <= 0) return false
    if (mainKind) transformed.amount = total
    transformed.bonusTokens = [...bonuses.filter((bonus) => !kindOf(bonus.token)),
      // The bonus tokens the other replacements added keep their sources excluded from the new creations.
      ...bonuses.filter((bonus) => kindOf(bonus.token)).map((bonus) => ({ token: null, amount: 0, sourceEffectId: bonus.sourceEffectId })),
      ...operation.tokens.filter((kind) => kind !== mainKind).map((kind) => ({ token: structuredClone(kind), amount: total, sourceEffectId: effect.id, preserveTapped: true }))]
    return true
  }
  return false
}

export function applyStaticDamageReplacements(seats, turnState, event, transformed, options, unpreventable, applyReplacementEffectsFn) {
  if (transformed.type === 'damage' && Number.isSafeInteger(transformed.targetSeatId)
    && (transformed.amount ?? 0) > 0 && !unpreventable) {
    const targetSeat = seats.find((seat) => seat.id === transformed.targetSeatId)
    const source = typeof transformed.sourceCardId === 'string'
      ? findBattlefieldCard(seats, transformed.sourceCardId)
      : null
    const sourceControllerSeatId = transformed.sourceControllerSeatId ?? source?.seat.id
      ?? turnState.stack?.find((item) => item.sourceCardId === transformed.sourceCardId)
        ?.controllerSeatId
    if (targetSeat && Number.isSafeInteger(sourceControllerSeatId)
      && sourceControllerSeatId !== targetSeat.id
      && (targetSeat.battlefieldCards ?? []).some((card) =>
        getCardDamagePreventionDefinition(card)
          .preventsOneDamageFromOpponentSourcesToController)) {
      transformed.amount = Math.max(0, transformed.amount - 1)
    }
  }
  if (transformed.type === 'damage' && (transformed.amount ?? 0) >= 3
    && /\b(?:Instant|Sorcery)\b/i.test(transformed.sourceCardTypeLine ?? '')
    && seats.some((seat) => seat.id === transformed.targetSeatId
      && (seat.battlefieldCards ?? []).some((card) =>
        cardHasRule(card, 'capsInstantSorceryDamageToControllerAtTwo', seats, turnState) === true))) {
    transformed.amount = 2
  }
  if (transformed.type === 'damage' && !unpreventable
    && Number.isSafeInteger(transformed.targetSeatId)
    && seats.some((seat) => seat.id === transformed.targetSeatId
      && (seat.battlefieldCards ?? []).some((card) =>
        landHasRule(getLandRulesDefinition(card), 'preventsAllDamageToController')))) {
    transformed.amount = 0
  }
  if (transformed.type === 'damage' && typeof transformed.targetCardId === 'string') {
    const target = findBattlefieldCard(seats, transformed.targetCardId)
    if (target && options.shieldCounterUsed !== true && Number.isSafeInteger(target.card.shieldCounters)
      && target.card.shieldCounters > 0 && (transformed.amount ?? 0) > 0) {
      target.card.shieldCounters -= 1
      if (target.card.shieldCounters === 0) delete target.card.shieldCounters
      // DP1: the counter is removed, but the damage is dealt.
      if (!unpreventable) transformed.amount = 0
    }
    const characteristics = target && !unpreventable
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (target && characteristics && isCreature(target.card, characteristics)
      && seats.some((seat) => (seat.battlefieldCards ?? []).some((card) =>
        getCardDamagePreventionDefinition(card).preventsAllDamageToCreatures))) {
      transformed.amount = 0
    }
    if (target && characteristics && isCreature(target.card, characteristics)
      && seats.some((seat) => (seat.battlefieldCards ?? []).some((equipment) => {
        const lifeThreshold =
          equipment.attachedPreventsAllDamageToAttachedCreatureIfControllerLifeAtLeast
        return equipment.attachedToCardId === target.card.id
          && Number.isSafeInteger(lifeThreshold)
          && Number.isSafeInteger(seat.lifeTotal)
          && seat.lifeTotal >= lifeThreshold
      }))) {
      transformed.amount = 0
    }
    if (target && !unpreventable && event.combatDamage !== true
      && seats.some((seat) => (seat.battlefieldCards ?? []).some((equipment) =>
        equipment.attachedToCardId === target.card.id
        && equipment.attachedPreventsNoncombatDamageToAttachedCreature === true))) {
      transformed.amount = 0
    }
    if (target && !unpreventable && event.combatDamage === true
      && (turnState.attackers ?? []).some((attacker) => attacker.cardId === target.card.id)
      && seats.some((seat) => seat.id === target.seat.id
        && (seat.battlefieldCards ?? []).some((card) =>
          getCardDamagePreventionDefinition(card)
            .preventsCombatDamageToAttackingCreaturesYouControl))) {
      transformed.amount = 0
    }
    if (target && characteristics && isCreature(target.card, characteristics)
      && seats.some((seat) => (seat.battlefieldCards ?? []).some((equipment) =>
        equipment.attachedToCardId === target.card.id
        && equipment.attachedPreventsAllDamageToAttachedCreatureIfControllerHasFullParty === true
        && getPartyMemberCount(
          seat.id,
          seats,
          turnState.continuousEffects ?? [],
          turnState,
        ) === 4))) {
      transformed.amount = 0
    }
    if (target && characteristics && hasKeyword(characteristics, 'Absorb')) {
      const amount = getKeywordValue(target.card, 'Absorb', seats, turnState)
      if (amount !== null) transformed.amount = Math.max(0, (transformed.amount ?? 0) - amount)
    }
  }
  if (transformed.type === 'damage') {
    const source = typeof transformed.sourceCardId === 'string'
      ? findBattlefieldCard(seats, transformed.sourceCardId)
      : null
    const target = typeof transformed.targetCardId === 'string'
      ? findBattlefieldCard(seats, transformed.targetCardId)
      : null
    const targetCharacteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
      : null
    if (target && targetCharacteristics && isCreature(target.card, targetCharacteristics)) {
      for (const seat of seats) {
        for (const equipment of seat.battlefieldCards ?? []) {
          if (equipment.attachedToCardId !== target.card.id) continue
          const equipRules = getCardEquipAbility(equipment)
          // DP1: only the doubling below isn't prevention.
          if (!unpreventable && Number.isSafeInteger(equipRules?.attached.preventsDamageToAttachedCreatureAmount)) {
            transformed.amount = Math.max(0, (transformed.amount ?? 0)
              - equipRules.attached.preventsDamageToAttachedCreatureAmount)
          }
          if (!unpreventable && equipRules?.attached.preventsDamageToAttachedCreatureByControllerCreatureCount === true) {
            const creatureCount = seat.battlefieldCards.filter((permanent) =>
              isCreature(permanent, deriveCardCharacteristics(
                permanent, turnState.continuousEffects ?? [], seats, turnState,
              ))).length
            transformed.amount = Math.max(0, (transformed.amount ?? 0) - creatureCount)
          }
          if (!unpreventable && transformed.combatDamage === true
            && equipRules?.attached.preventsCombatDamageToAttachedCreature === true) {
            transformed.amount = 0
          }
          if (!unpreventable && equipRules?.attached.preventsDamageToAttachedCreatureWithCounters === true
            && (transformed.amount ?? 0) > 0) {
            const amount = Math.min(999 - (target.card.plusOneCounters ?? 0), transformed.amount
              + computeAdditionalPlusOneCounters(target.seat, target.card, transformed.amount, seats, turnState, applyReplacementEffectsFn))
            if (amount > 0) {
              target.card.plusOneCounters = (target.card.plusOneCounters ?? 0) + amount
              target.card.showPlusOneCounters = true
            }
            transformed.amount = 0
          }
          if (transformed.combatDamage === true
            && equipRules?.attached.doublesCombatDamageToAttachedCreature === true
            && source?.card.id !== target.card.id) {
            transformed.amount = Math.min(999, (transformed.amount ?? 0) * 2)
          }
        }
      }
    }
    if (source) {
      for (const seat of seats) {
        for (const equipment of seat.battlefieldCards ?? []) {
          const equipRules = getCardEquipAbility(equipment)
          if (equipment.attachedToCardId === source.card.id
            && (equipRules?.attached.doublesAllDamageByAttachedCreature === true
              || (transformed.combatDamage === true
                && equipRules?.attached.doublesCombatDamageByAttachedCreature === true))) {
            transformed.amount = Math.min(999, (transformed.amount ?? 0) * 2)
          }
        }
      }
    }
    if (Number.isSafeInteger(transformed.targetSeatId)) {
      const damagedSeat = seats.find((seat) => seat.id === transformed.targetSeatId)
      const shield = damagedSeat?.battlefieldCards?.find((equipment) =>
        equipment.attachedToCardId
        && getCardEquipAbility(equipment)?.attached.redirectsDamageToControllerToAttachedCreature === true)
      const redirectedCreature = shield?.attachedToCardId
        ? findBattlefieldCard(seats, shield.attachedToCardId)
        : null
      if (redirectedCreature) {
        transformed.targetCardId = redirectedCreature.card.id
        transformed.targetSeatId = undefined
        transformed.targetIsCreature = true
      }
    }
  }
}
