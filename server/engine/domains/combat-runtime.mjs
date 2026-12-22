import { randomUUID } from 'node:crypto'
import { deriveCardCharacteristics, findBattlefieldCard, getKeywordValue, isCreature } from '../../rules-characteristics.mjs'
import { getCardRuleDefinition, getCardSpell, getPlayerStatics, keywordEntryAmount } from '../../card-rules.mjs'
import { currentManaValue } from '../object-characteristics.mjs'
import { matchesObject } from '../filters.mjs'
import { payableLife } from '../spell-cast-helpers.mjs'
import { moveCardToExile } from '../../table/card-movement.mjs'
import { transformPermanent } from '../../faces/transform.mjs'
import { getBrutalHordechiefCombatEffect } from './combat-statics.mjs'

// Shared engine helpers for Combat Rules, Creature Keywords, Banding & Damage/Life Replacements.


// ---------------------------------------------------------------------------
// 1. Devour extensions (CR 702.82a-c): quality filters, Devour X, token/non-cast devour
// ---------------------------------------------------------------------------

export function getDevourSpec(card, spellDefinition = null) {
  if (!card || typeof card !== 'object') return null
  const entryRules = spellDefinition ?? getCardSpell(card)
  const permanent = entryRules?.permanent ?? {}
  const isX = permanent.devourX === true
  const printedKeyword = keywordEntryAmount(card, 'Devour')
  const tokenKeyword = Number.isSafeInteger(card.keywordValues?.Devour) && card.keywordValues.Devour > 0
    ? card.keywordValues.Devour
    : null
  const amount = Number.isSafeInteger(permanent.devour) && permanent.devour > 0
    ? permanent.devour
    : printedKeyword > 0
      ? printedKeyword
      : tokenKeyword
  if (!isX && (!Number.isSafeInteger(amount) || amount <= 0)) return null
  const filter = permanent.devourFilter && typeof permanent.devourFilter === 'object'
    ? structuredClone(permanent.devourFilter)
    : { types: ['Creature'] }
  return {
    amount: isX ? 0 : amount,
    x: isX,
    filter,
  }
}

export function devourCounterCount(spec, sacrificedCount) {
  if (!spec || !Number.isSafeInteger(sacrificedCount) || sacrificedCount <= 0) return 0
  return spec.x ? sacrificedCount * sacrificedCount : spec.amount * sacrificedCount
}

export function isValidDevourSacrifice(seats, turnState, controllerSeatId, found, spec) {
  if (!found || found.seat.id !== controllerSeatId) return false
  if (!spec) {
    const characteristics = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
    return isCreature(found.card, characteristics)
  }
  const ctx = {
    seats,
    turnState,
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId, sourceCardId: null },
  }
  return matchesObject(ctx, found.card, found.seat, spec.filter)
}

// ---------------------------------------------------------------------------
// 2. Tapped-for-ability turn tracking (snapshot-safe enumerable Symbol on turnState)
// ---------------------------------------------------------------------------

export const TAPPED_FOR_ABILITY_KEY = Symbol('p63bTappedForAbilityThisTurn')

export function recordTappedForAbility(turnState, seats, sourceCardId, tappedCard) {
  if (!turnState || typeof sourceCardId !== 'string' || !tappedCard?.id) return
  const source = findBattlefieldCard(seats, sourceCardId)?.card
  const sourceExits = source?.battlefieldExits ?? 0
  const bucket = turnState[TAPPED_FOR_ABILITY_KEY]
  const current = bucket && bucket.turnNumber === turnState.turnNumber
    ? bucket.entries
    : []
  const nextEntry = {
    sourceCardId,
    sourceExits,
    tappedCardId: tappedCard.id,
    tappedExits: tappedCard.battlefieldExits ?? 0,
  }
  turnState[TAPPED_FOR_ABILITY_KEY] = {
    turnNumber: turnState.turnNumber,
    entries: [...current, nextEntry],
  }
}

export function wasTappedForSourceAbilitiesThisTurn(ctx, card) {
  const turnState = ctx?.turnState
  const sourceCardId = ctx?.stackObject?.sourceCardId
  if (!turnState || typeof sourceCardId !== 'string' || !card?.id) return false
  const bucket = turnState[TAPPED_FOR_ABILITY_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  const sourceSnapshot = ctx.stackObject?.cardSnapshot
  const liveSource = findBattlefieldCard(ctx.seats ?? [], sourceCardId)?.card
  const expectedSourceExits = sourceSnapshot?.id === sourceCardId && Number.isSafeInteger(sourceSnapshot.battlefieldExits)
    ? sourceSnapshot.battlefieldExits
    : (liveSource?.battlefieldExits ?? 0)
  const cardExits = card.battlefieldExits ?? 0
  return bucket.entries.some((entry) =>
    entry.sourceCardId === sourceCardId
    && entry.sourceExits === expectedSourceExits
    && entry.tappedCardId === card.id
    && entry.tappedExits === cardExits)
}

// ---------------------------------------------------------------------------
// 3. Life payment replacement (Ashiok, Wicked Manipulator) & life-paid events (Font of Agonies)
// ---------------------------------------------------------------------------

export function collectCombatStaticRules(seats, turnState) {
  const entries = []
  for (const seat of seats ?? []) {
    if (seat.isEliminated) continue
    for (const card of seat.battlefieldCards ?? []) {
      if (card.isPhasedOut === true) continue
      const derived = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
      for (const rule of derived.combatStaticRules ?? []) {
        entries.push({ seat, card, rule })
      }
    }
  }
  return entries
}

export function hasExileLibraryInsteadOfPayLife(seats, turnState, seat, amount) {
  if (!seat || !Number.isSafeInteger(amount) || amount <= 0) return false
  if ((seat.mainDeck?.length ?? 0) < amount) return false
  return collectCombatStaticRules(seats, turnState).some(({ seat: owner, rule }) =>
    owner.id === seat.id && rule.kind === 'payLifeExileLibraryInstead')
}

export function canPayLifeWithReplacement(seats, turnState, seat, amount) {
  if (!seat || !Number.isSafeInteger(amount) || amount < 0) return false
  if (amount === 0) return true
  if (hasExileLibraryInsteadOfPayLife(seats, turnState, seat, amount)) return true
  return payableLife(seats, turnState, seat) >= amount
}

export function payLifeWithReplacement(seats, turnState, seat, amount, events, markLostLife) {
  if (!seat || !Number.isSafeInteger(amount) || amount <= 0) return { paid: 0, replaced: false }
  if (hasExileLibraryInsteadOfPayLife(seats, turnState, seat, amount)) {
    const exiledIds = []
    for (let i = 0; i < amount; i += 1) {
      const topCard = (seat.mainDeck ?? []).at(-1)
      if (!topCard) break
      const moved = moveCardToExile(seats, {
        id: topCard.id,
        sourceZone: 'library',
        sourceSeatId: seat.id,
        targetSeatId: seat.id,
      })
      if (moved.ok) {
        seat.deckCount = seat.mainDeck?.length ?? 0
        exiledIds.push(topCard.id)
        if (Array.isArray(events)) {
          events.push({ type: 'card-exiled', cardId: topCard.id, seatId: seat.id, fromZone: 'library' })
        }
      }
    }
    return { paid: 0, replaced: true, exiledCardIds: exiledIds }
  }
  seat.lifeTotal -= amount
  if (typeof markLostLife === 'function') {
    markLostLife(turnState, seat.id, seats, amount)
  }
  if (Array.isArray(events)) {
    events.push({ type: 'life-changed', seatId: seat.id, delta: -amount })
    events.push({ type: 'life-paid', seatId: seat.id, amount })
  }
  return { paid: amount, replaced: false }
}

export function emitLifePaidEvent(events, seatId, amount) {
  if (Array.isArray(events) && Number.isSafeInteger(seatId) && Number.isSafeInteger(amount) && amount > 0) {
    events.push({ type: 'life-paid', seatId, amount })
  }
}

// ---------------------------------------------------------------------------
// 4. Heat Wave block life tax (CR 509.1c/d)
// ---------------------------------------------------------------------------

export function computeBlockLifeTaxForNewAssignment(seats, turnState, blocker, attacker, blockerCharacteristics, existingBlockers) {
  const rules = collectCombatStaticRules(seats, turnState).filter(({ rule }) => rule.kind === 'nonblueBlockLifeTax')
  if (rules.length === 0) return 0
  const blockerSeatId = blocker.seat.id
  const blockerAlreadyBlocking = existingBlockers.some((entry) => entry.cardId === blocker.card.id)
  const blockerIsNonblue = !(blockerCharacteristics.colors ?? []).some((c) => String(c).toLocaleLowerCase('en') === 'u')
  const distinctExistingBlockersBySeat = new Set(
    existingBlockers
      .filter((entry) => findBattlefieldCard(seats, entry.cardId)?.seat.id === blockerSeatId)
      .map((entry) => entry.cardId),
  )
  const countBefore = distinctExistingBlockersBySeat.size
  const countAfter = blockerAlreadyBlocking ? countBefore : countBefore + 1

  let totalAdditionalLife = 0
  for (const { seat: ruleOwner, rule } of rules) {
    const perBlocker = Number.isSafeInteger(rule.amount) ? rule.amount : 1
    const wasTriggeredBefore = existingBlockers.some((entry) => {
      const bFound = findBattlefieldCard(seats, entry.cardId)
      const aFound = findBattlefieldCard(seats, entry.attackerId)
      if (!bFound || bFound.seat.id !== blockerSeatId || !aFound || aFound.seat.id !== ruleOwner.id) return false
      const bChars = deriveCardCharacteristics(bFound.card, turnState.continuousEffects ?? [], seats, turnState)
      return !(bChars.colors ?? []).some((c) => String(c).toLocaleLowerCase('en') === 'u')
    })
    const triggeredByThis = attacker.seat.id === ruleOwner.id && blockerIsNonblue
    const triggeredAfter = wasTriggeredBefore || triggeredByThis
    if (!triggeredAfter) continue
    const paidBefore = wasTriggeredBefore ? countBefore * perBlocker : 0
    const requiredAfter = countAfter * perBlocker
    totalAdditionalLife += Math.max(0, requiredAfter - paidBefore)
  }
  return totalAdditionalLife
}

// ---------------------------------------------------------------------------
// 5. Total Toxic value (CR 702.164b)
// ---------------------------------------------------------------------------

export function getTotalToxicValue(card, seats, turnState) {
  if (!card || typeof card !== 'object') return 0
  const value = getKeywordValue(card, 'Toxic', seats, turnState)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

// ---------------------------------------------------------------------------
// 6. Granted Riot (CR 702.136a-b / 614.12): Rhythm of the Wild, Spider-Punk, Uncivil Unrest
// ---------------------------------------------------------------------------

export function grantedRiotCount(seats, turnState, enteredCard, enteredSeat) {
  if (!enteredCard || !enteredSeat) return 0
  let count = 0
  for (const { seat: owner, card: sourceCard, rule } of collectCombatStaticRules(seats, turnState)) {
    if (rule.kind !== 'grantedRiot') continue
    if (rule.filter) {
      const ctx = {
        seats,
        turnState,
        bindings: {},
        subject: null,
        stackObject: { controllerSeatId: owner.id, sourceCardId: sourceCard.id },
      }
      if (!matchesObject(ctx, enteredCard, enteredSeat, rule.filter)) continue
    }
    count += 1
  }
  return count
}

// ---------------------------------------------------------------------------
// 7. Imprinted card printed power/toughness (Phyrexian Ingester, CR 607.2a)
// ---------------------------------------------------------------------------

export function getImprintedCardStat(ctx, stat) {
  const sourceId = ctx?.stackObject?.sourceCardId
  if (typeof sourceId !== 'string') return 0
  const source = findBattlefieldCard(ctx.seats ?? [], sourceId)?.card
  if (!source) return 0
  const imprintedId = source.imprintedCardId
  const exits = source.battlefieldExits ?? 0
  const card = (ctx.seats ?? []).flatMap((seat) => seat.exileCards ?? [])
    .find((item) => {
      if (typeof imprintedId === 'string') return item.id === imprintedId && item.exiledWithCardId === sourceId
      return item.exiledWithCardId === sourceId
        && (item.exiledWithLink === undefined || item.exiledWithLink.exits === exits)
    })
  if (!card) return 0
  const raw = stat === 'power' ? card.power : card.toughness
  const value = Number(raw)
  return Number.isFinite(value) ? value : 0
}

// ---------------------------------------------------------------------------
// 8. Saga final chapter resolved event (Narci, Fable Singer, CR 714.2d)
// ---------------------------------------------------------------------------

export function sagaFinalChapterResolvedEvent(seats, stackObject) {
  if (stackObject?.kind !== 'triggeredAbility') return null
  const match = /\bchapter (\d+)$/i.exec(stackObject.label ?? '')
  if (!match) return null
  const chapterNum = Number(match[1])
  if (!Number.isSafeInteger(chapterNum) || chapterNum <= 0) return null
  const found = typeof stackObject.sourceCardId === 'string'
    ? findBattlefieldCard(seats, stackObject.sourceCardId)
    : null
  const sagaCard = found?.card ?? stackObject.cardSnapshot
  if (!sagaCard || !/\bSaga\b/i.test(sagaCard.type_line ?? '')) return null
  const chapters = getCardRuleDefinition(sagaCard)?.sagaChapters
  if (!Array.isArray(chapters) || chapters.length === 0) return null
  const finalChapter = Math.max(...chapters.map((entry) => entry.chapter).filter(Number.isSafeInteger))
  if (chapterNum < finalChapter) return null
  return {
    type: 'saga-final-chapter-resolved',
    cardId: stackObject.sourceCardId,
    seatId: stackObject.controllerSeatId,
    manaValue: currentManaValue(sagaCard),
  }
}

// ---------------------------------------------------------------------------
// 9. Per-creature attack count this turn (Moraug, Fury of Akoum)
// ---------------------------------------------------------------------------

export const CREATURE_ATTACK_COUNT_KEY = Symbol('p63bCreatureAttackCountThisTurn')

export function recordCreatureAttackThisTurn(turnState, cardId) {
  if (!turnState || typeof cardId !== 'string') return
  const prev = turnState[CREATURE_ATTACK_COUNT_KEY]
  const fallbackCounts = turnState.attackCountsThisTurn?.turnNumber === turnState.turnNumber
    && turnState.attackCountsThisTurn.byCardId
    && typeof turnState.attackCountsThisTurn.byCardId === 'object'
    ? turnState.attackCountsThisTurn.byCardId
    : null
  const counts = prev && prev.turnNumber === turnState.turnNumber
    ? { ...prev.counts }
    : (fallbackCounts ? { ...fallbackCounts } : {})
  counts[cardId] = (counts[cardId] ?? 0) + 1
  turnState[CREATURE_ATTACK_COUNT_KEY] = { turnNumber: turnState.turnNumber, counts }
}

export function creatureAttackCountThisTurn(turnState, cardId) {
  if (!turnState || typeof cardId !== 'string') return 0
  const bucket = turnState[CREATURE_ATTACK_COUNT_KEY]
  if (bucket && bucket.turnNumber === turnState.turnNumber) {
    return bucket.counts?.[cardId] ?? 0
  }
  const finalized = turnState.attackCountsThisTurn?.turnNumber === turnState.turnNumber
    ? (turnState.attackCountsThisTurn.byCardId?.[cardId] ?? 0)
    : 0
  const unfinalizedNow = Array.isArray(turnState.attackers)
    && turnState.attackers.some((attack) => attack?.cardId === cardId)
    && ((turnState.step === 'declareAttackers' && !turnState.attackersFinalized)
      || (finalized === 0
        && ['declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'].includes(turnState.step)))
    ? 1
    : 0
  return finalized + unfinalizedNow
}

export function serializeCreatureAttackCountsThisTurn(turnState) {
  const bucket = turnState?.[CREATURE_ATTACK_COUNT_KEY]
  if (!bucket || !Number.isSafeInteger(bucket.turnNumber) || !bucket.counts || typeof bucket.counts !== 'object') {
    return null
  }
  const counts = Object.fromEntries(
    Object.entries(bucket.counts)
      .filter(([cardId, count]) => typeof cardId === 'string' && cardId.length <= 64
        && Number.isSafeInteger(count) && count > 0)
      .slice(0, 1000)
      .map(([cardId, count]) => [cardId, Math.min(1000, count)]),
  )
  return Object.keys(counts).length > 0 ? { turnNumber: bucket.turnNumber, counts } : null
}

export function hydrateCreatureAttackCountsThisTurn(turnState, raw) {
  if (!turnState || typeof turnState !== 'object' || !raw || typeof raw !== 'object' || Array.isArray(raw)) return
  if (!Number.isSafeInteger(raw.turnNumber) || raw.turnNumber < 0 || !raw.counts || typeof raw.counts !== 'object') return
  const counts = Object.fromEntries(
    Object.entries(raw.counts)
      .filter(([cardId, count]) => typeof cardId === 'string' && cardId.length <= 64
        && Number.isSafeInteger(count) && count > 0)
      .slice(0, 1000)
      .map(([cardId, count]) => [cardId, Math.min(1000, count)]),
  )
  if (Object.keys(counts).length > 0) {
    turnState[CREATURE_ATTACK_COUNT_KEY] = { turnNumber: raw.turnNumber, counts }
  }
}

// ---------------------------------------------------------------------------
// 10. Extra combat queue & per-combat constraints (Moraug, World at War,
//     Last Night Together, Illusionist's Gambit)
// ---------------------------------------------------------------------------

export const EXTRA_COMBAT_QUEUE_KEY = Symbol('p63bExtraCombatQueue')
export const ACTIVE_EXTRA_COMBAT_KEY = Symbol('p63bActiveExtraCombat')

export function queueExtraCombatSpec(turnState, spec = {}) {
  if (!turnState) return null
  const id = randomUUID()
  const prev = turnState[EXTRA_COMBAT_QUEUE_KEY]
  const queue = prev && prev.turnNumber === turnState.turnNumber ? [...prev.entries] : []
  const entry = {
    id,
    afterSecondMain: spec.afterSecondMain === true,
    ...(Array.isArray(spec.onlyCardIds) ? { onlyCardIds: [...spec.onlyCardIds] } : {}),
    ...(Array.isArray(spec.mustAttackCardIds) ? { mustAttackCardIds: [...spec.mustAttackCardIds] } : {}),
    ...(Array.isArray(spec.cantAttackSeatIds) ? { cantAttackSeatIds: [...spec.cantAttackSeatIds] } : {}),
    ...(spec.cantAttackPlaneswalkersOfSeatIds ? { cantAttackPlaneswalkersOfSeatIds: [...spec.cantAttackPlaneswalkersOfSeatIds] } : {}),
  }
  // CR 500.8: the most recently created additional phase happens first (LIFO for immediate extra combats).
  if (entry.afterSecondMain) queue.push(entry)
  else queue.unshift(entry)
  turnState[EXTRA_COMBAT_QUEUE_KEY] = { turnNumber: turnState.turnNumber, entries: queue }
  return id
}

export function hasPendingPostSecondMainCombat(turnState) {
  const bucket = turnState?.[EXTRA_COMBAT_QUEUE_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return bucket.entries.some((entry) => entry.afterSecondMain === true)
}

export function popNextExtraCombatSpec(turnState, fromPostSecondMain = false) {
  const bucket = turnState?.[EXTRA_COMBAT_QUEUE_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber || bucket.entries.length === 0) {
    delete turnState[ACTIVE_EXTRA_COMBAT_KEY]
    return null
  }
  const idx = fromPostSecondMain
    ? bucket.entries.findIndex((entry) => entry.afterSecondMain === true)
    : bucket.entries.findIndex((entry) => entry.afterSecondMain !== true)
  const effectiveIdx = idx >= 0 ? idx : 0
  const entries = [...bucket.entries]
  const [popped] = entries.splice(effectiveIdx, 1)
  turnState[EXTRA_COMBAT_QUEUE_KEY] = { turnNumber: turnState.turnNumber, entries }
  turnState[ACTIVE_EXTRA_COMBAT_KEY] = { turnNumber: turnState.turnNumber, spec: popped }
  return popped
}

export function activeExtraCombatSpec(turnState) {
  const active = turnState?.[ACTIVE_EXTRA_COMBAT_KEY]
  if (!active || active.turnNumber !== turnState.turnNumber) return null
  return active.spec ?? null
}

export function clearActiveExtraCombatSpec(turnState) {
  if (turnState && ACTIVE_EXTRA_COMBAT_KEY in turnState) delete turnState[ACTIVE_EXTRA_COMBAT_KEY]
}

export function extraCombatAttackError(turnState, attackerCardId, defenderSeatId) {
  const spec = activeExtraCombatSpec(turnState)
  if (!spec) return null
  if (Array.isArray(spec.onlyCardIds) && !spec.onlyCardIds.includes(attackerCardId)) {
    return 'Only the chosen creatures can attack during this combat phase.'
  }
  if (Array.isArray(spec.cantAttackSeatIds) && spec.cantAttackSeatIds.includes(defenderSeatId)
    && (!Array.isArray(spec.mustAttackCardIds) || spec.mustAttackCardIds.includes(attackerCardId))) {
    return 'That creature cannot attack that player or their planeswalkers this combat.'
  }
  return null
}

// ---------------------------------------------------------------------------
// 11. Blocker removal, become-unblocked, reassignment & swap
//     (Balduvian Warlord, False Orders, Ydwen Efreet, General Jarkeld)
// ---------------------------------------------------------------------------

export const ATTACKER_EVER_BLOCKERS_KEY = Symbol('p63bAttackerEverBlockers')

export function recordAttackerBlockerThisCombat(turnState, attackerId, blockerId) {
  if (!turnState || typeof attackerId !== 'string' || typeof blockerId !== 'string') return
  const phase = Number.isSafeInteger(turnState.combatPhaseNumber) ? turnState.combatPhaseNumber : 0
  const prev = turnState[ATTACKER_EVER_BLOCKERS_KEY]
  const byAttacker = prev && prev.turnNumber === turnState.turnNumber && prev.combatPhaseNumber === phase
    ? { ...prev.byAttacker }
    : {}
  const list = Array.isArray(byAttacker[attackerId]) ? byAttacker[attackerId] : []
  byAttacker[attackerId] = list.includes(blockerId) ? list : [...list, blockerId]
  turnState[ATTACKER_EVER_BLOCKERS_KEY] = { turnNumber: turnState.turnNumber, combatPhaseNumber: phase, byAttacker }
}

export function attackerHadOtherBlockerThisCombat(turnState, attackerId, excludedBlockerId) {
  const phase = Number.isSafeInteger(turnState.combatPhaseNumber) ? turnState.combatPhaseNumber : 0
  const bucket = turnState?.[ATTACKER_EVER_BLOCKERS_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber || bucket.combatPhaseNumber !== phase) return false
  const list = bucket.byAttacker?.[attackerId] ?? []
  return list.some((id) => id !== excludedBlockerId)
}

// ---------------------------------------------------------------------------
// 12. Blocker & attacker chooser overrides
//     (Melee, Odric Master Tactician, Invasion Plans, Master Warcraft, Berserker's Frenzy)
// ---------------------------------------------------------------------------

export function blockerChooserOverrideSeatId(seats, turnState) {
  const brutal = getBrutalHordechiefCombatEffect(turnState)
  if (brutal && Number.isSafeInteger(brutal.controllerSeatId)) return brutal.controllerSeatId
  const overrideEffects = (turnState?.playerEffects ?? []).filter((eff) => eff.kind === 'chooseBlockersOverride')
  if (overrideEffects.length > 0) {
    const latest = overrideEffects.at(-1)
    if (Number.isSafeInteger(latest?.controllerSeatId)) return latest.controllerSeatId
  }
  const hasInvasionPlans = collectCombatStaticRules(seats, turnState).some(({ rule }) => rule.kind === 'attackingPlayerDeclaresBlocks')
  if (hasInvasionPlans && Number.isSafeInteger(turnState?.activeSeatId)) return turnState.activeSeatId
  return null
}

export function attackerChooserOverrideSeatId(turnState) {
  const overrideEffects = (turnState?.playerEffects ?? []).filter((eff) => eff.kind === 'chooseAttackersOverride')
  if (overrideEffects.length > 0) {
    const latest = overrideEffects.at(-1)
    if (Number.isSafeInteger(latest?.controllerSeatId)) return latest.controllerSeatId
  }
  return null
}

// ---------------------------------------------------------------------------
// 13. Flagbearer targeting rule (Coalition Honor Guard, Standard Bearer)
// ---------------------------------------------------------------------------

export function flagbearerTargetingError(seats, turnState, actorSeatId, chosenCardIds, canLegallyTargetCard) {
  if (!Array.isArray(chosenCardIds) || typeof canLegallyTargetCard !== 'function') return null
  const opponentFlagbearers = collectCombatStaticRules(seats, turnState)
    .filter(({ seat, rule }) => rule.kind === 'flagbearer' && seat.id !== actorSeatId)
    .map(({ card }) => card)
  if (opponentFlagbearers.length === 0) return null
  const allFlagbearersOnBattlefield = new Set(
    (seats ?? []).flatMap((seat) => (seat.battlefieldCards ?? [])
      .filter((card) => {
        if (card.isPhasedOut === true) return false
        const derived = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
        return /\bFlagbearer\b/i.test(derived.typeLine ?? '')
      })
      .map((card) => card.id)),
  )
  if (chosenCardIds.some((id) => allFlagbearersOnBattlefield.has(id))) return null
  const anyFlagbearerLegal = [...allFlagbearersOnBattlefield].some((id) => canLegallyTargetCard(id))
  if (!anyFlagbearerLegal) return null
  return 'You must choose at least one Flagbearer on the battlefield as a target if able.'
}

// ---------------------------------------------------------------------------
// 14. Enduring Angel life-loss replacement (CR 614.1a / 701.28c)
// ---------------------------------------------------------------------------

export function applyEnduringAngelLifeReplacement(seats, turnState, seat, proposedLifeTotal, events) {
  if (!seat || !Number.isSafeInteger(proposedLifeTotal) || proposedLifeTotal > 0) return null
  const angels = collectCombatStaticRules(seats, turnState)
    .filter(({ seat: owner, rule }) => owner.id === seat.id && rule.kind === 'enduringAngelLifeReplacement')
  if (angels.length === 0) return null
  const { card: angel } = angels[0]
  const previousLife = seat.lifeTotal
  const transformed = transformPermanent(angel, seats, turnState)
  seat.lifeTotal = 3
  const delta = 3 - previousLife
  if (Array.isArray(events) && delta !== 0) {
    events.push({ type: 'life-changed', seatId: seat.id, delta })
  }
  if (transformed === true) {
    if (Array.isArray(events)) {
      events.push({ type: 'permanent-transformed', cardId: angel.id, seatId: seat.id, cardName: angel.name })
    }
  } else {
    // CR 701.28c: If it didn't transform this way (e.g. a token/clone copy), you lose the game.
    seat.isEliminated = true
    if (Array.isArray(events)) {
      events.push({ type: 'player-lost-game', seatId: seat.id, reason: 'Enduring Angel did not transform.' })
    }
  }
  return { replaced: true, delta }
}

// ---------------------------------------------------------------------------
// 15. Felix Five-Boots combat-damage-to-player trigger doubler
// ---------------------------------------------------------------------------

export function combatDamagePlayerTriggerBonus(seats, turnState, event, definition) {
  if (!event || event.type !== 'damage-dealt' || event.combatDamage !== true) return 0
  if (!Number.isSafeInteger(event.targetSeatId)) return 0
  if (typeof definition?.sourceCardId !== 'string' || !Number.isSafeInteger(definition?.controllerSeatId)) return 0
  const sourcePerm = findBattlefieldCard(seats, definition.sourceCardId)
  if (!sourcePerm || sourcePerm.seat.id !== definition.controllerSeatId) return 0
  const dealer = typeof event.sourceCardId === 'string' ? findBattlefieldCard(seats, event.sourceCardId) : null
  if (!dealer || dealer.seat.id !== definition.controllerSeatId) return 0
  const dealerChars = deriveCardCharacteristics(dealer.card, turnState?.continuousEffects ?? [], seats, turnState)
  if (!isCreature(dealer.card, dealerChars)) return 0
  return collectCombatStaticRules(seats, turnState)
    .filter(({ seat, rule }) => seat.id === definition.controllerSeatId && rule.kind === 'doubleCombatDamagePlayerTriggers')
    .length
}

// ---------------------------------------------------------------------------
// 16. Ogre Enforcer single-source lethal damage tracking
// ---------------------------------------------------------------------------

const DAMAGE_MARKED_BY_SOURCE_KEY = Symbol('p63bDamageMarkedBySource')
const DEATHTOUCH_SOURCES_KEY = Symbol('p63bDeathtouchSources')

export function recordDamageMarkedBySource(card, sourceCardId, amount, hasDeathtouch = false) {
  if (!card || typeof sourceCardId !== 'string' || !Number.isSafeInteger(amount) || amount <= 0) return
  card[DAMAGE_MARKED_BY_SOURCE_KEY] ??= {}
  card[DAMAGE_MARKED_BY_SOURCE_KEY][sourceCardId] = (card[DAMAGE_MARKED_BY_SOURCE_KEY][sourceCardId] ?? 0) + amount
  if (hasDeathtouch) {
    card[DEATHTOUCH_SOURCES_KEY] ??= []
    if (!card[DEATHTOUCH_SOURCES_KEY].includes(sourceCardId)) card[DEATHTOUCH_SOURCES_KEY].push(sourceCardId)
  }
}

export function clearDamageMarkedBySource(card) {
  if (!card) return
  delete card[DAMAGE_MARKED_BY_SOURCE_KEY]
  delete card[DEATHTOUCH_SOURCES_KEY]
}

export function hasLethalDamageForOgreEnforcer(seats, turnState, card, toughness, prederived = null) {
  const derived = prederived ?? deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
  const needsSingleSource = (derived.combatStaticRules ?? []).some((r) => r.kind === 'lethalDamageSingleSource')
  if (!needsSingleSource) return null
  if (Array.isArray(card[DEATHTOUCH_SOURCES_KEY]) && card[DEATHTOUCH_SOURCES_KEY].length > 0) return true
  const maxFromOne = Math.max(0, ...Object.values(card[DAMAGE_MARKED_BY_SOURCE_KEY] ?? {}).filter(Number.isSafeInteger))
  return toughness > 0 && maxFromOne >= toughness
}

// ---------------------------------------------------------------------------
// 17. Diseased Vermin: remember players previously dealt combat damage by this object (CR 400.7)
// ---------------------------------------------------------------------------

const COMBAT_DAMAGED_SEATS_KEY = Symbol('p63bCombatDamagedSeats')

export function recordCombatDamagedSeatOnPermanent(card, seatId) {
  if (!card || !Number.isSafeInteger(seatId)) return
  const exits = card.battlefieldExits ?? 0
  const prev = card[COMBAT_DAMAGED_SEATS_KEY]
  const seatIds = prev && prev.exits === exits ? [...prev.seatIds] : []
  if (!seatIds.includes(seatId)) seatIds.push(seatId)
  card[COMBAT_DAMAGED_SEATS_KEY] = { exits, seatIds }
}

export function wasPreviouslyDealtCombatDamageBySource(ctx, seatId) {
  const sourceId = ctx?.stackObject?.sourceCardId
  if (typeof sourceId !== 'string' || !Number.isSafeInteger(seatId)) return false
  const source = findBattlefieldCard(ctx.seats ?? [], sourceId)?.card
  if (!source) return false
  const exits = source.battlefieldExits ?? 0
  const bucket = source[COMBAT_DAMAGED_SEATS_KEY]
  return bucket?.exits === exits && Array.isArray(bucket.seatIds) && bucket.seatIds.includes(seatId)
}

// ---------------------------------------------------------------------------
// 18. Season of the Witch: track creatures that could have attacked this turn
// ---------------------------------------------------------------------------

export const COULD_ATTACK_THIS_TURN_KEY = Symbol('p63bCouldAttackThisTurn')

export function recordCouldAttackThisTurn(turnState, cardIds) {
  if (!turnState || !Array.isArray(cardIds)) return
  const prev = turnState[COULD_ATTACK_THIS_TURN_KEY]
  const existing = prev && prev.turnNumber === turnState.turnNumber ? prev.cardIds : []
  turnState[COULD_ATTACK_THIS_TURN_KEY] = {
    turnNumber: turnState.turnNumber,
    cardIds: [...new Set([...existing, ...cardIds])],
  }
}

export function couldHaveAttackedThisTurn(turnState, cardId) {
  const bucket = turnState?.[COULD_ATTACK_THIS_TURN_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return bucket.cardIds.includes(cardId)
}

// ---------------------------------------------------------------------------
// 21. Oracle en-Vec: target opponent's next turn chosen must attack, others can't
// ---------------------------------------------------------------------------

function activeOracleEnVecEntries(turnState, seatId) {
  const entries = turnState?.oracleEnVecEffects
  if (!Array.isArray(entries) || entries.length === 0) return []
  const active = []
  for (const entry of entries) {
    if (entry.targetSeatId !== seatId) continue
    if (entry.activeTurnNumber === undefined && turnState.activeSeatId === seatId
      && Number.isSafeInteger(turnState.turnNumber) && turnState.turnNumber > entry.createdTurnNumber) {
      entry.activeTurnNumber = turnState.turnNumber
    }
    if (entry.activeTurnNumber === turnState.turnNumber) active.push(entry)
  }
  return active
}

export function oracleEnVecAttackError(turnState, seatId, card) {
  const entries = activeOracleEnVecEntries(turnState, seatId)
  for (const entry of entries) {
    const allowed = entry.chosenCardIds.includes(card.id)
      && (entry.chosenExits?.[card.id] ?? 0) === (card.battlefieldExits ?? 0)
    if (!allowed) {
      return `${card.name} can't attack this turn because it wasn't chosen for Oracle en-Vec.`
    }
  }
  return null
}

export function isOracleEnVecMustAttack(turnState, seatId, card) {
  const entries = activeOracleEnVecEntries(turnState, seatId)
  return entries.some((entry) => entry.chosenCardIds.includes(card.id)
    && (entry.chosenExits?.[card.id] ?? 0) === (card.battlefieldExits ?? 0))
}

// ---------------------------------------------------------------------------
// 22. Custom combat damage assignment (Cunning Giant, Butcher Orgg, Defensive Formation)
// ---------------------------------------------------------------------------

export function collectCustomCombatDamageChoices(seats, turnState, getCombatDamagePower, canDealCombatDamageThisStep, getBlockersForAttack) {
  const recorded = turnState.customCombatDamage
  const decided = recorded?.turnNumber === turnState.turnNumber && recorded?.step === turnState.step
    ? new Set(recorded.decidedCardIds ?? []) : new Set()
  const rules = collectCombatStaticRules(seats, turnState)
  const defensiveFormationSeatIds = new Set(
    rules.filter(({ rule }) => rule.kind === 'defensiveFormation').map(({ seat }) => seat.id),
  )
  const choices = []
  for (const attack of turnState.attackers ?? []) {
    if (decided.has(attack.cardId)) continue
    const attacker = findBattlefieldCard(seats, attack.cardId)
    if (!attacker || !canDealCombatDamageThisStep(attacker.card, seats, turnState)) continue
    const power = getCombatDamagePower(attacker.card, seats, turnState)
    if (!Number.isSafeInteger(power) || power <= 0) continue
    const derived = deriveCardCharacteristics(attacker.card, turnState.continuousEffects ?? [], seats, turnState)
    const p63b = derived.combatStaticRules ?? []
    const blockerAssignments = getBlockersForAttack(turnState, attack)
    const isUnblocked = blockerAssignments.length === 0 && attack.remainsBlocked !== true
    const defenderSeat = seats.find((s) => s.id === attack.defenderSeatId && !s.isEliminated)
    const defenderCreatures = (defenderSeat?.battlefieldCards ?? []).filter((c) => {
      if (c.isPhasedOut === true) return false
      return isCreature(c, deriveCardCharacteristics(c, turnState.continuousEffects ?? [], seats, turnState))
    })

    if (p63b.some((r) => r.kind === 'butcherOrgg') && defenderSeat) {
      choices.push({
        kind: 'butcherOrgg',
        attackerCardId: attacker.card.id,
        attackerName: attacker.card.name,
        chooserSeatId: attacker.seat.id,
        defenderSeatId: defenderSeat.id,
        power,
        recipients: [
          { value: `seat:${defenderSeat.id}`, label: defenderSeat.playerName ?? `Player ${defenderSeat.id}` },
          ...defenderCreatures.map((c) => ({ value: `card:${c.id}`, label: c.name })),
        ],
      })
      continue
    }

    if (p63b.some((r) => r.kind === 'cunningGiant') && isUnblocked && defenderSeat && defenderCreatures.length > 0) {
      choices.push({
        kind: 'cunningGiant',
        attackerCardId: attacker.card.id,
        attackerName: attacker.card.name,
        chooserSeatId: attacker.seat.id,
        power,
        recipients: [
          { value: '__default__', label: `Defending player (${defenderSeat.playerName ?? `Player ${defenderSeat.id}`})` },
          ...defenderCreatures.map((c) => ({ value: `card:${c.id}`, label: c.name })),
        ],
      })
      continue
    }

    if (!attack.defenderCardId && defensiveFormationSeatIds.has(attack.defenderSeatId) && blockerAssignments.length > 0) {
      const hasTrample = (derived.keywords ?? []).some((k) => String(k).toLowerCase() === 'trample')
      if (blockerAssignments.length > 1 || hasTrample) {
        const blockerRecipients = blockerAssignments
          .map((b) => findBattlefieldCard(seats, b.cardId)?.card)
          .filter(Boolean)
          .map((c) => ({ value: `card:${c.id}`, label: c.name }))
        if (blockerRecipients.length > 0) {
          choices.push({
            kind: 'defensiveFormation',
            attackerCardId: attacker.card.id,
            attackerName: attacker.card.name,
            chooserSeatId: attack.defenderSeatId,
            defenderSeatId: attack.defenderSeatId,
            power,
            recipients: [
              ...blockerRecipients,
              ...(hasTrample && defenderSeat
                ? [{ value: `seat:${defenderSeat.id}`, label: `${defenderSeat.playerName ?? `Player ${defenderSeat.id}`} (trample)` }]
                : []),
            ],
          })
        }
      }
    }
  }
  return choices
}

export function customCombatDamageAssignments(turnState, attackerCardId) {
  const recorded = turnState?.customCombatDamage
  if (!recorded || recorded.turnNumber !== turnState.turnNumber || recorded.step !== turnState.step) return null
  return recorded.byAttacker?.[attackerCardId] ?? null
}

export function recordCustomDamage(turnState, attackerCardId, assignments) {
  const prev = turnState.customCombatDamage
  const same = prev?.turnNumber === turnState.turnNumber && prev?.step === turnState.step
  turnState.customCombatDamage = {
    turnNumber: turnState.turnNumber,
    step: turnState.step,
    decidedCardIds: [...new Set([...(same ? prev.decidedCardIds ?? [] : []), attackerCardId])],
    byAttacker: {
      ...(same ? prev.byAttacker ?? {} : {}),
      ...(assignments ? { [attackerCardId]: assignments } : {}),
    },
  }
}
