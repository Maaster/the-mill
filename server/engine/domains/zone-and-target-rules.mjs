import { isPermanentActiveFaceUp } from '../../faces/face-down-identity.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../rules-state/rules-counters.mjs'
import { findPlayerEffects } from '../../rules-state/player-effects.mjs'
import { isExiledWithEarlierObject } from '../exile-and-escape-helpers.mjs'

// Zones, Entry Rules, Targeting, Graveyard Order, Exile, Library & Command Zone.
// Kept browser-bundle safe (no `node:*` imports) so `server/rules-characteristics.mjs`
// can import helpers directly.


// ---------------------------------------------------------------------------
// 1. Untap replacements (CR 614.1a — Bewitching Leechcraft, Freyalise's Winds)
// ---------------------------------------------------------------------------

/**
 * Check untap-step replacement effects for a single tapped permanent during
 * its controller's untap step.
 * Returns:
 *  - 'skip' if an untap replacement prevented/replaced untapping
 *  - 'untap' if normal untapping should proceed
 */
export function applyP63eUntapReplacements(seats, turnState, seat, card, characteristics, untapEvents, cardHasRuleFn) {
  // Freyalise's Winds: "If a permanent with a wind counter on it would untap
  // during its controller's untap step, remove all wind counters from it instead."
  const hasFreyalisesWinds = seats.some((controller) =>
    (controller.battlefieldCards ?? []).some((source) =>
      cardHasRuleFn(source, 'untapRemoveAllWindCounters', seats, turnState) === true))
  if (hasFreyalisesWinds) {
    const windCount = getCounterAmount(card, 'wind')
    if (windCount > 0) {
      adjustPermanentCounter(card, 'wind', -windCount)
      untapEvents.push({
        type: 'counter-removed',
        cardId: card.id,
        seatId: seat.id,
        counterType: 'wind',
        amount: windCount,
        remaining: 0,
      })
      return 'skip'
    }
  }

  // Bewitching Leechcraft: Enchanted creature has "If this creature would untap
  // during your untap step, remove a +1/+1 counter from it instead. If you do, untap it."
  if (characteristics?.untapRemovePlusOneToUntap === true) {
    const plusOne = getCounterAmount(card, '+1/+1')
    if (plusOne > 0) {
      adjustPermanentCounter(card, '+1/+1', -1)
      untapEvents.push({
        type: 'counter-removed',
        cardId: card.id,
        seatId: seat.id,
        counterType: '+1/+1',
        amount: 1,
        remaining: plusOne - 1,
      })
      return 'untap'
    }
    return 'skip'
  }

  return 'untap'
}

// ---------------------------------------------------------------------------
// 2. Entry replacements (CR 614.1c — Hallowed Moonlight, Primeval Spawn,
//    Essence of the Wild, Infinite Reflection, Displaced Dinosaurs)
// ---------------------------------------------------------------------------

const processedEntryEvents = new WeakSet()

export function shouldExileCastPermanentInstead(stackObject, getCardSpellFn, manaSpentAmountFn) {
  if (!stackObject?.cardSnapshot) return false
  const entryRules = getCardSpellFn(stackObject.cardSnapshot)
  if (entryRules?.permanent?.exileIfNotCastOrNoManaSpent !== true) return false
  if (stackObject.kind !== 'spell') return true
  const spent = manaSpentAmountFn(stackObject.castManaSpent, 'total')
  return spent <= 0
}

function isHistoricTypeLine(typeLine) {
  const line = String(typeLine ?? '')
  return /\b(Artifact|Legendary|Saga)\b/i.test(line)
}

function applyStaticEntryCopy(targetCard, original, seats, turnState, helpers) {
  const {
    getCardRuleDefinition,
    getCardRuleStatics,
    getCardActivatedAbilityDefinition,
    getCardLandRulesDefinitions,
    getCardTriggers,
    getCopiedTriggers,
    addCopyLayer,
    upFaceValues,
  } = helpers
  const copiedExceptions = (original.copiedTriggeredAbilities ?? []).filter((trigger) => trigger.granted !== true)
  const rule = getCardRuleDefinition(original)
  const statics = getCardRuleStatics(original)
  const activated = getCardActivatedAbilityDefinition(original, seats, { includeSuppressed: true })?.activatedAbilities ?? []
  const land = getCardLandRulesDefinitions(original)
  const up = upFaceValues(original)
  if (original.isTransformed === true) copiedExceptions.push(...getCardTriggers(original))
  const definitionName = original.copiedDefinitionName ?? undefined
  const COPIABLE_FIELDS = ['name', 'type_line', 'oracle_text', 'power', 'toughness', 'loyalty', 'defense', 'colors', 'mana_cost', 'cmc', 'keywords', 'keywordValues', 'keywordCosts']
  const copiedChars = Object.fromEntries(COPIABLE_FIELDS.filter((k) => up[k] !== undefined).map((k) => [k, structuredClone(up[k])]))
  addCopyLayer(targetCard, null, () => {
    Object.assign(targetCard, {
      ...copiedChars,
      ...(definitionName !== undefined ? { copiedDefinitionName: definitionName } : {}),
      copiedCardRuleDefinition: structuredClone(rule ?? {}),
      copiedCardRuleStatics: structuredClone(statics ?? []),
      copiedCardActivatedAbilities: structuredClone(activated ?? []),
      copiedCardLandRulesDefinitions: structuredClone(land ?? [null]),
      copiedTriggeredAbilities: structuredClone(copiedExceptions),
      copiedFromCardId: original.id,
    })
  })
}

export function applyP63eEntryReplacements(seats, turnState, events, helpers) {
  if (!Array.isArray(events) || events.length === 0) return
  const {
    findBattlefieldCard,
    deriveCardCharacteristics,
    isCreature,
    getCardSpell,
    cardHasRule,
  } = helpers

  const entryEvents = events.filter((event) =>
    event?.type === 'permanent-entered'
    && typeof event.cardId === 'string'
    && event.replacedByExile !== true
    && !processedEntryEvents.has(event))
  if (entryEvents.length === 0) return

  const enteringIds = new Set(entryEvents.map((event) => event.cardId))
  const hallowedMoonlightActive = turnState
    ? (turnState.playerEffects ?? []).some((e) =>
      e.kind === 'exileNonCastEnteringCreatures' && e.createdTurnNumber === turnState.turnNumber)
    : false

  // Pass 1: Non-cast exile replacements (Hallowed Moonlight & Primeval Spawn).
  for (const event of entryEvents) {
    processedEntryEvents.add(event)
    if (event.wasCast === true) continue
    const found = findBattlefieldCard(seats, event.cardId)
    if (!found) continue
    const { card, seat } = found
    const spellPerm = getCardSpell(card)?.permanent
    const primevalReplace = spellPerm?.exileIfNotCastOrNoManaSpent === true
    let moonlightReplace = false
    if (hallowedMoonlightActive) {
      const chars = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
      moonlightReplace = isCreature(card, chars)
    }
    if (!primevalReplace && !moonlightReplace) continue

    const idx = (seat.battlefieldCards ?? []).findIndex((c) => c.id === card.id)
    if (idx !== -1) seat.battlefieldCards.splice(idx, 1)
    const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
    const owner = seats.find((s) => s.id === ownerSeatId) ?? seat
    if (card.isToken !== true) {
      owner.exileCards ??= []
      const exiled = { ...card }
      delete exiled.rotation
      delete exiled.x
      delete exiled.y
      delete exiled.summoningSick
      delete exiled.damageMarked
      exiled.exiledFaceDown = false
      owner.exileCards.push(exiled)
    }
    event.replacedByExile = true
    events.push({
      type: 'card-exiled',
      cardId: card.id,
      seatId: owner.id,
      cardName: card.name,
      fromZone: 'entryReplacement',
    })
  }

  // Pass 2: Static enters-as-a-copy replacements (Essence of the Wild, Infinite Reflection).
  for (const event of entryEvents) {
    if (event.replacedByExile === true) continue
    const found = findBattlefieldCard(seats, event.cardId)
    if (!found) continue
    const { card, seat } = found
    const chars = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
    if (!isCreature(card, chars)) continue

    // Essence of the Wild: "Creatures you control enter as a copy of this creature."
    const essenceSource = (seat.battlefieldCards ?? []).find((source) =>
      source.id !== card.id
      && !enteringIds.has(source.id)
      && cardHasRule(source, 'creaturesEnterAsCopyOfSource', seats, turnState) === true)
    if (essenceSource) {
      applyStaticEntryCopy(card, essenceSource, seats, turnState, helpers)
      event.cardName = card.name
      continue
    }

    // Infinite Reflection: "Nontoken creatures you control enter as a copy of enchanted creature."
    if (card.isToken !== true) {
      const reflectionSource = (seat.battlefieldCards ?? []).find((source) =>
        source.id !== card.id
        && !enteringIds.has(source.id)
        && typeof source.attachedToCardId === 'string'
        && cardHasRule(source, 'nontokenCreaturesEnterAsCopyOfEnchanted', seats, turnState) === true)
      if (reflectionSource) {
        const host = findBattlefieldCard(seats, reflectionSource.attachedToCardId)
        if (host && host.card.id !== card.id) {
          applyStaticEntryCopy(card, host.card, seats, turnState, helpers)
          event.cardName = card.name
        }
      }
    }
  }

  // Pass 3: Displaced Dinosaurs — "As a historic permanent you control enters,
  // it becomes a 7/7 Dinosaur creature in addition to its other types."
  if (turnState) {
    for (const event of entryEvents) {
      if (event.replacedByExile === true) continue
      const found = findBattlefieldCard(seats, event.cardId)
      if (!found) continue
      const { card, seat } = found
      const dinoSource = (seat.battlefieldCards ?? []).find((source) =>
        source.id !== card.id
        && !enteringIds.has(source.id)
        && cardHasRule(source, 'historicEntersAsDinosaur', seats, turnState) === true)
      if (!dinoSource) continue
      const chars = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isHistoricTypeLine(chars.typeLine ?? card.type_line)) continue

      turnState.continuousEffects ??= []
      const baseTs = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
      turnState.nextEffectTimestamp = baseTs + 3
      const exits = Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0
      turnState.continuousEffects.push(
        {
          id: `displaced-dino-type:${card.id}:${exits}:${baseTs}`,
          sourceCardId: dinoSource.id,
          controllerSeatId: seat.id,
          targetCardId: card.id,
          targetBattlefieldExits: exits,
          layer: 'type',
          duration: 'permanent',
          timestamp: baseTs,
          operation: { type: 'addCardType', cardType: 'Creature' },
        },
        {
          id: `displaced-dino-sub:${card.id}:${exits}:${baseTs + 1}`,
          sourceCardId: dinoSource.id,
          controllerSeatId: seat.id,
          targetCardId: card.id,
          targetBattlefieldExits: exits,
          layer: 'type',
          duration: 'permanent',
          timestamp: baseTs + 1,
          operation: { type: 'addSubtype', subtype: 'Dinosaur' },
        },
        {
          id: `displaced-dino-pt:${card.id}:${exits}:${baseTs + 2}`,
          sourceCardId: dinoSource.id,
          controllerSeatId: seat.id,
          targetCardId: card.id,
          targetBattlefieldExits: exits,
          layer: 'powerToughnessSet',
          duration: 'permanent',
          timestamp: baseTs + 2,
          operation: { type: 'setPowerToughness', power: 7, toughness: 7 },
        },
      )
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Combat attack/block owner checks (Xantcha, Become the Pilot)
// ---------------------------------------------------------------------------

export function cantAttackOwnerOrOwnersPlaneswalkersError(seats, attacker, defender, defendingPermanent, cardHasRuleFn) {
  if (!attacker?.card || !defender) return null
  if (cardHasRuleFn(attacker.card, 'cantAttackOwnerOrOwnersPlaneswalkers', seats, undefined) !== true) return null
  const ownerSeatId = Number.isSafeInteger(attacker.card.ownerSeatId) ? attacker.card.ownerSeatId : attacker.seat?.id
  if (defender.id !== ownerSeatId) return null
  if (defendingPermanent && !/\bPlaneswalker\b/i.test(defendingPermanent.card?.type_line ?? '')) return null
  return `${attacker.card.name ?? 'That creature'} can't attack its owner or planeswalkers its owner controls.`
}

export function cantBeBlockedUnlessAttackingOwnerError(attacker, defender, attackerCharacteristics) {
  if (!attacker?.card || !defender || attackerCharacteristics?.cantBeBlockedUnlessAttackingOwner !== true) return null
  const ownerSeatId = Number.isSafeInteger(attacker.card.ownerSeatId) ? attacker.card.ownerSeatId : attacker.seat?.id
  if (defender.id === ownerSeatId) return null
  return `${attacker.card.name ?? 'That creature'} can't be blocked unless it's attacking its owner or a permanent its owner controls.`
}

// ---------------------------------------------------------------------------
// 4. Guess / Pile turn watcher (The Celestial Toymaker)
// ---------------------------------------------------------------------------

export const GUESS_OR_PILE_SYMBOL = Symbol.for('p63eGuessOrPileThisTurn')

export function recordGuessOrPileAction(turnState, stackObjectId = null) {
  if (!turnState || !Object.isExtensible(turnState)) return
  const cur = turnState[GUESS_OR_PILE_SYMBOL]?.turnNumber === turnState.turnNumber
    ? turnState[GUESS_OR_PILE_SYMBOL]
    : (turnState[GUESS_OR_PILE_SYMBOL] = { turnNumber: turnState.turnNumber, count: 0, seenIds: [] })
  const key = typeof stackObjectId === 'string' && stackObjectId.length > 0 ? stackObjectId : null
  if (key && cur.seenIds.includes(key)) return
  if (key) cur.seenIds.push(key)
  cur.count += 1
}

export function guessOrPileCountThisTurn(turnState) {
  if (!turnState) return 0
  const cur = turnState[GUESS_OR_PILE_SYMBOL]
  return cur && cur.turnNumber === turnState.turnNumber ? cur.count : 0
}

// ---------------------------------------------------------------------------
// 5. Leonin Arbiter paid search exemption (CR 116.2e)
// ---------------------------------------------------------------------------

export const SEARCH_EXEMPTION_SYMBOL = Symbol.for('p63eSearchExemptionsThisTurn')

export function recordSearchExemptionPaid(turnState, seatId, sourceCardId) {
  if (!turnState || !Object.isExtensible(turnState) || !Number.isSafeInteger(seatId) || typeof sourceCardId !== 'string') return
  const cur = turnState[SEARCH_EXEMPTION_SYMBOL]?.turnNumber === turnState.turnNumber
    ? turnState[SEARCH_EXEMPTION_SYMBOL]
    : (turnState[SEARCH_EXEMPTION_SYMBOL] = { turnNumber: turnState.turnNumber, bySeat: {} })
  const set = (cur.bySeat[seatId] ??= [])
  if (!set.includes(sourceCardId)) set.push(sourceCardId)
}

export function unpaidSearchLockArbiters(seats, turnState, seatId, cardHasRuleFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId)) return []
  const cur = turnState?.[SEARCH_EXEMPTION_SYMBOL]
  const paid = cur && cur.turnNumber === turnState?.turnNumber ? (cur.bySeat[seatId] ?? []) : []
  return seats.flatMap((controller) => (controller.battlefieldCards ?? [])
    .filter((card) => cardHasRuleFn(card, 'cantSearchLibrariesWithPaidExemption', seats, turnState) === true
      && !paid.includes(card.id))
    .map((card) => ({ card, seat: controller })))
}

// ---------------------------------------------------------------------------
// 6. Opposition Agent search controller override
// ---------------------------------------------------------------------------

export function findOpponentSearchController(seats, turnState, searchingSeatId, cardHasRuleFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(searchingSeatId)) return null
  for (const seat of seats) {
    if (seat.id === searchingSeatId || seat.isEliminated) continue
    const source = (seat.battlefieldCards ?? []).find((card) =>
      cardHasRuleFn(card, 'controlOpponentSearch', seats, turnState) === true)
    if (source) return { controllerSeat: seat, sourceCard: source }
  }
  return null
}

// ---------------------------------------------------------------------------
// 7. Graveyard order above helpers (Ashen Ghoul, Death Spark, Krovikan Horror, Nether Shadow)
// ---------------------------------------------------------------------------

/**
 * In seat.graveyardCards, index 0 is the bottom (oldest) and index length - 1 is the top (newest).
 * Cards "above" a card at `idx` are those at indices `idx + 1 ... length - 1`.
 * The card "directly above" it is at `idx + 1`.
 */
export function getCardsAboveInGraveyard(seats, cardId) {
  if (!Array.isArray(seats) || typeof cardId !== 'string') return null
  for (const seat of seats) {
    const gy = seat.graveyardCards ?? []
    const idx = gy.findIndex((card) => card.id === cardId)
    if (idx !== -1) {
      return { seat, index: idx, above: gy.slice(idx + 1), directlyAbove: gy[idx + 1] ?? null }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// 8. Volrath's Shapeshifter top-of-graveyard creature text overlay (Layer 1)
// ---------------------------------------------------------------------------

export function getTopGraveyardCreatureForShapeshifter(card, seats) {
  if (!card || !Array.isArray(seats)) return null
  const controller = seats.find((seat) => (seat.battlefieldCards ?? []).some((perm) => perm.id === card.id))
  if (!controller) return null
  const gy = controller.graveyardCards ?? []
  if (gy.length === 0) return null
  const top = gy[gy.length - 1]
  if (!top || !/\bCreature\b/i.test((top.type_line ?? '').split('//', 1)[0])) return null
  return top
}

// Graveyard/Exile/Library Moves, Search Replacements,
// Targeting, Phasing, Durations & Linked Cards helpers.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs`
// remains 100% browser-bundle safe.


// Enumerable Symbol keys on `turnState` survive `{ ...turnState }` step changes
// while remaining invisible to JSON snapshots (RV42 snapshot-safe turn state).
const ENERGY_SPENT_OR_LOST_KEY = Symbol.for('mtg.p64e.energySpentOrLostThisTurn')
const COUNTER_PUT_ON_PERM_KEY = Symbol.for('mtg.p64e.counterPutOnPermThisTurn')
const FIRST_TARGET_ACTIVATION_KEY = Symbol.for('mtg.p64e.firstCreatureTargetActivationUsed')
const SURVEILLED_CARDS_KEY = Symbol.for('mtg.p64e.surveilledCardsThisTurn')
const FIRESTORM_PHOENIX_LOCK_KEY = Symbol.for('mtg.p64e.firestormPhoenixLocks')
const CHAOS_MOON_MODE_KEY = Symbol.for('mtg.p64e.chaosMoonMode')
const UNPREVENTABLE_TARGET_KEY = Symbol.for('mtg.p64e.unpreventableDamageTargets')
const PRIORITY_BOARDING_USED_KEY = Symbol.for('mtg.p64e.priorityBoardingUsed')
const BARAL_KARI_ZEV_USED_KEY = Symbol.for('mtg.p64e.firstInstantSorceryCastCount')
const FORAGED_THIS_TURN_KEY = Symbol.for('mtg.p64e.foragedThisTurn')

function ensureTurnBucket(turnState, key, init) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  const existing = turnState[key]
  if (existing && existing.turnNumber === turnState.turnNumber) return existing
  const fresh = { turnNumber: turnState.turnNumber, ...init() }
  turnState[key] = fresh
  return fresh
}

// ---------------------------------------------------------------------------
// 1. Blaster Hulk — Energy paid or lost this turn
// ---------------------------------------------------------------------------
export function recordEnergyPaidOrLost(turnState, seatId, amount) {
  if (!Number.isSafeInteger(seatId) || !Number.isSafeInteger(amount) || amount <= 0) return
  const bucket = ensureTurnBucket(turnState, ENERGY_SPENT_OR_LOST_KEY, () => ({ bySeat: {} }))
  if (!bucket) return
  bucket.bySeat = { ...bucket.bySeat, [seatId]: Math.min(999, (bucket.bySeat[seatId] ?? 0) + amount) }
}

export function getEnergyPaidOrLostThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return 0
  const bucket = turnState[ENERGY_SPENT_OR_LOST_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return 0
  return bucket.bySeat?.[seatId] ?? 0
}

// ---------------------------------------------------------------------------
// 2. Fractal Tender — Did controller put a counter on this permanent this turn?
// ---------------------------------------------------------------------------
export function recordCounterPutOnPermanent(turnState, putterSeatId, cardId, exits = 0) {
  if (!Number.isSafeInteger(putterSeatId) || typeof cardId !== 'string') return
  const bucket = ensureTurnBucket(turnState, COUNTER_PUT_ON_PERM_KEY, () => ({ entries: [] }))
  if (!bucket) return
  const token = `${putterSeatId}\0${cardId}\0${exits ?? 0}`
  if (!bucket.entries.includes(token)) {
    bucket.entries = [...bucket.entries, token].slice(-200)
  }
}

export function didSeatPutCounterOnPermanentThisTurn(turnState, seatId, cardId, exits = 0) {
  if (!turnState || !Number.isSafeInteger(seatId) || typeof cardId !== 'string') return false
  const bucket = turnState[COUNTER_PUT_ON_PERM_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return bucket.entries.includes(`${seatId}\0${cardId}\0${exits ?? 0}`)
}

// ---------------------------------------------------------------------------
// 3. Professor Hojo — First activated ability during your turn targeting a
//    creature you control costs {2} less
// ---------------------------------------------------------------------------
export function hasUsedFirstCreatureTargetActivation(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const bucket = turnState[FIRST_TARGET_ACTIVATION_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return bucket.seats.includes(seatId)
}

export function markFirstCreatureTargetActivationUsed(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return
  const bucket = ensureTurnBucket(turnState, FIRST_TARGET_ACTIVATION_KEY, () => ({ seats: [] }))
  if (!bucket) return
  if (!bucket.seats.includes(seatId)) bucket.seats = [...bucket.seats, seatId]
}

export function getFirstTargetingActivationReduction(seats, turnState, actorSeatId, targetedCreatureSeatIds, cardHasRuleFn, hasLostFn) {
  if (!turnState || !Array.isArray(seats) || turnState.activeSeatId !== actorSeatId) return 0
  if (!Array.isArray(targetedCreatureSeatIds) || !targetedCreatureSeatIds.includes(actorSeatId)) return 0
  if (hasUsedFirstCreatureTargetActivation(turnState, actorSeatId)) return 0
  const actorSeat = seats.find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!actorSeat) return 0
  let total = 0
  for (const perm of actorSeat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'firstTargetingActivationCostsLess', seats, turnState) === true
      && !hasLostFn?.(perm, seats, turnState)) {
      total += 2
    }
  }
  return total
}

// ---------------------------------------------------------------------------
// 4. Eye of Duskmantle & Darkblade Agent — Surveilled cards / surveilled this turn
// ---------------------------------------------------------------------------
export function recordSurveilledCards(turnState, seatId, cardIds = []) {
  if (!Number.isSafeInteger(seatId)) return
  const bucket = ensureTurnBucket(turnState, SURVEILLED_CARDS_KEY, () => ({ seats: [], bySeat: {} }))
  if (!bucket) return
  if (!bucket.seats.includes(seatId)) bucket.seats = [...bucket.seats, seatId]
  const prev = bucket.bySeat[seatId] ?? []
  const merged = [...new Set([...prev, ...(cardIds ?? []).filter((id) => typeof id === 'string')])].slice(-200)
  bucket.bySeat = { ...bucket.bySeat, [seatId]: merged }
}

export function didSeatSurveilThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const bucket = turnState[SURVEILLED_CARDS_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return bucket.seats.includes(seatId)
}

export function wasCardSurveilledBySeatThisTurn(turnState, seatId, cardId) {
  if (!turnState || !Number.isSafeInteger(seatId) || typeof cardId !== 'string') return false
  const bucket = turnState[SURVEILLED_CARDS_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return (bucket.bySeat?.[seatId] ?? []).includes(cardId)
}

// ---------------------------------------------------------------------------
// 5. Firestorm Phoenix — Revealed in hand and can't be played until owner's next turn
// ---------------------------------------------------------------------------
export function setFirestormPhoenixPlayLock(turnState, cardId, ownerSeatId) {
  if (!turnState || !Object.isExtensible(turnState) || typeof cardId !== 'string' || !Number.isSafeInteger(ownerSeatId)) return
  const prev = Array.isArray(turnState[FIRESTORM_PHOENIX_LOCK_KEY]) ? turnState[FIRESTORM_PHOENIX_LOCK_KEY] : []
  const createdTurnNumber = turnState.turnNumber ?? 1
  const ownerCompletedAtCreation = turnState.completedTurnsBySeatId?.[ownerSeatId] ?? 0
  turnState[FIRESTORM_PHOENIX_LOCK_KEY] = [
    ...prev.filter((entry) => entry.cardId !== cardId),
    { cardId, ownerSeatId, createdTurnNumber, ownerCompletedAtCreation },
  ].slice(-40)
}

export function isCardLockedByFirestormPhoenix(turnState, cardId) {
  if (!turnState || typeof cardId !== 'string') return false
  const list = turnState[FIRESTORM_PHOENIX_LOCK_KEY]
  if (!Array.isArray(list) || list.length === 0) return false
  const entry = list.find((e) => e.cardId === cardId)
  if (!entry) return false
  // Expires when owner's next turn begins (a turn later than creation where owner is active,
  // or after owner has completed a turn since creation).
  const turnAdvanced = (turnState.turnNumber ?? 1) > entry.createdTurnNumber
  if (turnAdvanced && turnState.activeSeatId === entry.ownerSeatId) return false
  const completedNow = turnState.completedTurnsBySeatId?.[entry.ownerSeatId] ?? 0
  if (completedNow > entry.ownerCompletedAtCreation) return false
  return true
}

export function expireFirestormPhoenixLocksOnTurnStart(turnState, activeSeatId) {
  if (!turnState || !Array.isArray(turnState[FIRESTORM_PHOENIX_LOCK_KEY])) return
  turnState[FIRESTORM_PHOENIX_LOCK_KEY] = turnState[FIRESTORM_PHOENIX_LOCK_KEY]
    .filter((entry) => !(entry.ownerSeatId === activeSeatId && (turnState.turnNumber ?? 1) > entry.createdTurnNumber))
}

// ---------------------------------------------------------------------------
// 6. Chaos Moon — Odd/Even permanent count mana rules until end of turn
// ---------------------------------------------------------------------------
export function setChaosMoonModeThisTurn(turnState, mode) {
  if (mode !== 'odd' && mode !== 'even') return
  const bucket = ensureTurnBucket(turnState, CHAOS_MOON_MODE_KEY, () => ({ modes: [] }))
  if (!bucket) return
  bucket.modes = [...bucket.modes, mode].slice(-20)
}

export function getChaosMoonModesThisTurn(turnState) {
  if (!turnState) return []
  const bucket = turnState[CHAOS_MOON_MODE_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return []
  return bucket.modes ?? []
}

// ---------------------------------------------------------------------------
// 7. Whippoorwill — Damage to target creature can't be prevented or redirected this turn
// ---------------------------------------------------------------------------
export function markCreatureDamageUnpreventableThisTurn(turnState, cardId, exits = 0) {
  if (typeof cardId !== 'string') return
  const bucket = ensureTurnBucket(turnState, UNPREVENTABLE_TARGET_KEY, () => ({ entries: [] }))
  if (!bucket) return
  const token = `${cardId}\0${exits ?? 0}`
  if (!bucket.entries.includes(token)) bucket.entries = [...bucket.entries, token].slice(-100)
}

export function isCreatureDamageUnpreventableThisTurn(turnState, cardId, exits = 0) {
  if (!turnState || typeof cardId !== 'string') return false
  const bucket = turnState[UNPREVENTABLE_TARGET_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return bucket.entries.includes(`${cardId}\0${exits ?? 0}`)
}

// ---------------------------------------------------------------------------
// 8. Priority Boarding — Once-per-turn die-roll reveal tracker
// ---------------------------------------------------------------------------
export function hasUsedPriorityBoardingThisTurn(turnState, sourceCardId, exits = 0) {
  if (!turnState || typeof sourceCardId !== 'string') return false
  const bucket = turnState[PRIORITY_BOARDING_USED_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return false
  return bucket.entries.includes(`${sourceCardId}\0${exits ?? 0}`)
}

export function markPriorityBoardingUsedThisTurn(turnState, sourceCardId, exits = 0) {
  if (typeof sourceCardId !== 'string') return
  const bucket = ensureTurnBucket(turnState, PRIORITY_BOARDING_USED_KEY, () => ({ entries: [] }))
  if (!bucket) return
  const token = `${sourceCardId}\0${exits ?? 0}`
  if (!bucket.entries.includes(token)) bucket.entries = [...bucket.entries, token].slice(-100)
}

// ---------------------------------------------------------------------------
// 9. Baral and Kari Zev — First instant or sorcery spell cast this turn
// ---------------------------------------------------------------------------
export function recordInstantOrSorceryCastThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return 0
  const bucket = ensureTurnBucket(turnState, BARAL_KARI_ZEV_USED_KEY, () => ({ bySeat: {} }))
  if (!bucket) return 0
  const next = (bucket.bySeat[seatId] ?? 0) + 1
  bucket.bySeat = { ...bucket.bySeat, [seatId]: next }
  return next
}

export function getInstantOrSorceryCastCountThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return 0
  const bucket = turnState[BARAL_KARI_ZEV_USED_KEY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber) return 0
  return bucket.bySeat?.[seatId] ?? 0
}

// ---------------------------------------------------------------------------
// 10. Aven Mindcensor — Opponent library search top-N limit
// ---------------------------------------------------------------------------
export function getOpponentSearchTopCardsLimit(seats, turnState, searcherSeatId, getRuleDefFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(searcherSeatId) || typeof getRuleDefFn !== 'function') return null
  let minLimit = null
  for (const seat of seats) {
    if (seat.isEliminated || seat.id === searcherSeatId) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (!isPermanentActiveFaceUp(perm)) continue
      const ruleDef = getRuleDefFn(perm)
      const limit = ruleDef?.opponentSearchTopCardsLimit
      if (Number.isSafeInteger(limit) && limit >= 1 && !hasLostFn?.(perm, seats, turnState)) {
        minLimit = minLimit === null ? limit : Math.min(minLimit, limit)
      }
    }
  }
  return minLimit
}

// ---------------------------------------------------------------------------
// 11. Bruvac the Grandiloquent — Opponent mill multiplier
// ---------------------------------------------------------------------------
export function getOpponentMillMultiplier(seats, turnState, millingSeatId, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(millingSeatId) || typeof cardHasRuleFn !== 'function') return 1
  let doublers = 0
  for (const seat of seats) {
    if (seat.isEliminated || seat.id === millingSeatId) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'opponentMillDouble', seats, turnState) === true
        && !hasLostFn?.(perm, seats, turnState)) {
        doublers += 1
      }
    }
  }
  return doublers > 0 ? Math.min(1024, 2 ** Math.min(doublers, 10)) : 1
}

// ---------------------------------------------------------------------------
// 12. Disciple of Caelus Nin & The Phasing of Zhalfir — Phasing-in locks
// ---------------------------------------------------------------------------
export function arePermanentsPreventedFromPhasingIn(seats, turnState, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return false
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'permanentsCantPhaseIn', seats, turnState) === true
        && !hasLostFn?.(perm, seats, turnState)) {
        return true
      }
    }
  }
  return false
}

export function isPhasedGroupLockedByControlledSource(seats, group) {
  if (!group || typeof group.phaseInLockedSourceCardId !== 'string') return false
  const controller = seats.find((s) => s.id === group.phaseInLockedControllerSeatId && !s.isEliminated)
  if (!controller) return false
  const source = (controller.battlefieldCards ?? []).find((p) => p.id === group.phaseInLockedSourceCardId)
  if (!source) return false
  if (Number.isSafeInteger(group.phaseInLockedSourceExits)
    && (source.battlefieldExits ?? 0) !== group.phaseInLockedSourceExits) {
    return false
  }
  return true
}

// ---------------------------------------------------------------------------
// 13. Pardic Firecat — Graveyard name alias for spells named Flame Burst
// ---------------------------------------------------------------------------
export function matchesGraveyardNameAlias(card, expectedName, resolvingSpellName, getRuleDefFn) {
  if (!card || typeof expectedName !== 'string' || typeof resolvingSpellName !== 'string') return false
  if (typeof getRuleDefFn !== 'function') return false
  const alias = getRuleDefFn(card)?.graveyardNameAliasForSpell
  if (!alias || typeof alias !== 'object') return false
  const norm = (s) => String(s ?? '').trim().toLocaleLowerCase('en')
  return norm(alias.forSpellName) === norm(resolvingSpellName)
    && norm(alias.asName) === norm(expectedName)
}

// ---------------------------------------------------------------------------
// 14. Jubilant Skybonder — Per-targeted-flying-creature opponent spell tax (+{2} each)
// ---------------------------------------------------------------------------
export function getOpponentTargetedFlyingTax(seats, turnState, casterSeatId, targetedCardIds, deriveFn, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !Array.isArray(targetedCardIds) || targetedCardIds.length === 0) return 0
  if (typeof cardHasRuleFn !== 'function' || typeof deriveFn !== 'function') return 0
  const uniqueIds = [...new Set(targetedCardIds.filter((id) => typeof id === 'string'))]
  if (uniqueIds.length === 0) return 0
  let tax = 0
  for (const seat of seats) {
    if (seat.isEliminated || seat.id === casterSeatId) continue
    let skybonderCount = 0
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'flyingCreaturesCostOpponentsTwoMoreToTarget', seats, turnState) === true
        && !hasLostFn?.(perm, seats, turnState)) {
        skybonderCount += 1
      }
    }
    if (skybonderCount === 0) continue
    for (const id of uniqueIds) {
      const target = (seat.battlefieldCards ?? []).find((p) => p.id === id)
      if (!target) continue
      const chars = deriveFn(target, turnState?.continuousEffects ?? [], seats, turnState)
      if (!/\bCreature\b/i.test(String(chars?.typeLine ?? target.type_line ?? ''))) continue
      const hasFlying = (chars?.keywords ?? []).some((k) => String(k).toLocaleLowerCase('en') === 'flying')
      if (hasFlying) tax += 2 * skybonderCount
    }
  }
  return tax
}

// ---------------------------------------------------------------------------
// 15. Myth Unbound — Commander costs {1} less for each time cast from CZ this game
// ---------------------------------------------------------------------------
export function getMythUnboundCommanderReduction(seats, turnState, casterSeatId, card, isCommanderFn, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !card || typeof isCommanderFn !== 'function' || typeof cardHasRuleFn !== 'function') return 0
  const seat = seats.find((s) => s.id === casterSeatId && !s.isEliminated)
  if (!seat || !isCommanderFn(seat, card)) return 0
  const castCount = Math.max(0, Number(seat.commanderCastCount ?? 0))
  if (castCount <= 0) return 0
  let count = 0
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'commanderCostsLessPerCastFromCommandZone', seats, turnState) === true
      && !hasLostFn?.(perm, seats, turnState)) {
      count += 1
    }
  }
  return count * castCount
}

// ---------------------------------------------------------------------------
// 16. Whipgrass Entangler — Granted attack/block tax {1} per Cleric on battlefield
// ---------------------------------------------------------------------------
export function getWhipgrassClericTax(seats, turnState, card, deriveFn) {
  if (!card || !turnState || card.whipgrassClericTaxTurnNumber !== turnState.turnNumber) return 0
  const stacks = Number.isSafeInteger(card.whipgrassClericTaxStacks) ? card.whipgrassClericTaxStacks : 1
  if (stacks <= 0) return 0
  let clerics = 0
  for (const seat of seats ?? []) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      const chars = deriveFn ? deriveFn(perm, turnState.continuousEffects ?? [], seats, turnState) : null
      const tl = String(chars?.typeLine ?? perm.type_line ?? '')
      if (/\bCleric\b/i.test(tl)) clerics += 1
    }
  }
  return clerics * stacks
}

// ---------------------------------------------------------------------------
// 17. Share the Spoils — Any player during their turn may play/cast linked exiled cards
// ---------------------------------------------------------------------------
export function findShareTheSpoilsGrants(seats, turnState, card, actorSeatId, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !turnState || !card || turnState.activeSeatId !== actorSeatId) return []
  if (typeof cardHasRuleFn !== 'function') return []
  const grants = []
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (card.exiledWithCardId !== perm.id) continue
      if (isExiledWithEarlierObject(card, perm.id, perm.battlefieldExits ?? 0)) continue
      if (cardHasRuleFn(perm, 'shareTheSpoilsExilePlay', seats, turnState) === true
        && !hasLostFn?.(perm, seats, turnState)) {
        grants.push({
          controllerSeatId: actorSeatId,
          sourceCardId: perm.id,
          sourceExits: perm.battlefieldExits ?? 0,
          allowLandPlay: true,
          anyColorMana: true,
          shareTheSpoilsSourceId: perm.id,
        })
      }
    }
  }
  return grants
}

// ---------------------------------------------------------------------------
// 18. Shaman's Trance — Play lands and cast spells from other players' graveyards this turn
// ---------------------------------------------------------------------------
export function hasShamansTrancePermission(turnState, actorSeatId) {
  return Boolean((turnState?.playerEffects ?? []).some((e) => e.kind === 'shamansTrancePlayOtherGraveyards'
    && e.seatId === actorSeatId && e.turnNumber === turnState.turnNumber))
}

export function isBlockedFromOwnGraveyardByShamansTrance(turnState, actorSeatId) {
  return Boolean((turnState?.playerEffects ?? []).some((e) => e.kind === 'shamansTranceBlockOwnGraveyard'
    && e.seatId === actorSeatId && e.turnNumber === turnState.turnNumber))
}

// ---------------------------------------------------------------------------
// 19. Eye of Duskmantle — Play/cast surveilled-this-turn cards from your graveyard paying life = MV
// ---------------------------------------------------------------------------
export function findEyeOfDuskmantleGrant(seats, turnState, card, actorSeatId, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !turnState || !card || typeof cardHasRuleFn !== 'function') return null
  if (!wasCardSurveilledBySeatThisTurn(turnState, actorSeatId, card.id)) return null
  const actorSeat = seats.find((s) => s.id === actorSeatId && !s.isEliminated)
  if (!actorSeat || !(actorSeat.graveyardCards ?? []).some((c) => c.id === card.id)) return null
  for (const perm of actorSeat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'playSurveilledFromGraveyardForLife', seats, turnState) === true
      && !hasLostFn?.(perm, seats, turnState)) {
      return {
        controllerSeatId: actorSeatId,
        sourceCardId: perm.id,
        sourceExits: perm.battlefieldExits ?? 0,
        allowLandPlay: true,
        free: true,
        payLifeEqualToManaValue: true,
        unlimited: true,
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// 20. Emblazoned Golem — Validate X distinct colored mana spent on kicker X
// ---------------------------------------------------------------------------
const COLOR_KEYS = ['white', 'blue', 'black', 'red', 'green']

export function canPayDistinctColoredKickerX(payment, xValue, nonXBaseCost = {}) {
  if (!Number.isSafeInteger(xValue) || xValue < 0) return false
  if (xValue === 0) return true
  if (xValue > 5) return false
  if (!payment || typeof payment !== 'object') return false
  // After subtracting required colored pips from the non-X base cost, at least xValue
  // distinct colors must have >= 1 mana available in `payment`.
  let distinctRemaining = 0
  for (const color of COLOR_KEYS) {
    const paid = Number(payment[color] ?? 0)
    const req = Number(nonXBaseCost?.[color] ?? 0)
    if (paid - req >= 1) distinctRemaining += 1
  }
  return distinctRemaining >= xValue
}

// ---------------------------------------------------------------------------
// 21. Defending player check for spells (Yare)
// ---------------------------------------------------------------------------
export function getDefendingPlayerSeatIds(seats, turnState) {
  const attackers = Array.isArray(turnState?.attackers) && turnState.attackers.length > 0
    ? turnState.attackers
    : (turnState?.combat?.attackers ?? [])
  if (!Array.isArray(attackers) || attackers.length === 0) return []
  const ids = new Set()
  for (const atk of attackers) {
    const defSeat = atk?.defenderSeatId ?? atk?.targetSeatId
    if (Number.isSafeInteger(defSeat)) ids.add(defSeat)
    if (typeof atk?.defenderCardId === 'string') {
      const owner = (seats ?? []).find((s) => (s.battlefieldCards ?? []).some((p) => p.id === atk.defenderCardId))
      if (owner) ids.add(owner.id)
    }
  }
  return [...ids]
}

// ---------------------------------------------------------------------------
// 22. Continuous effect custom duration checks (Soul Sculptor, Rootwater Matriarch)
// ---------------------------------------------------------------------------
export function isContinuousEffectStillActiveP64e(effect, seats) {
  if (!effect || typeof effect !== 'object') return true
  if (typeof effect.whileTargetEnchantedCardId === 'string') {
    const allBattlefield = (seats ?? []).flatMap((s) => s.battlefieldCards ?? [])
    const target = allBattlefield.find((p) => p.id === effect.whileTargetEnchantedCardId)
    if (!target) return false
    if (Number.isSafeInteger(effect.whileTargetEnchantedExits)
      && (target.battlefieldExits ?? 0) !== effect.whileTargetEnchantedExits) {
      return false
    }
    const hasAura = allBattlefield.some((p) => p.attachedToCardId === target.id && /\bAura\b/i.test(p.type_line ?? ''))
    if (!hasAura) return false
  }
  return true
}

export function expireCreatureCastContinuousEffects(turnState) {
  if (!Array.isArray(turnState?.continuousEffects)) return
  turnState.continuousEffects = turnState.continuousEffects.filter((e) => e?.untilAnyPlayerCastsCreatureSpell !== true)
}

// ---------------------------------------------------------------------------
// 23. Myr Welder — Linked exiled cards activated abilities helper
// ---------------------------------------------------------------------------
export function getLinkedExiledActivatedAbilities(card, seats, getCardRuleDefinitionFn) {
  if (!card || !Array.isArray(seats) || typeof getCardRuleDefinitionFn !== 'function') return []
  const out = []
  const exits = card.battlefieldExits ?? 0
  for (const seat of seats) {
    for (const exiled of seat.exileCards ?? []) {
      if (exiled.exiledWithCardId !== card.id) continue
      if (isExiledWithEarlierObject(exiled, card.id, exits)) continue
      const def = getCardRuleDefinitionFn(exiled)
      const acts = def?.activatedAbilities ?? []
      if (acts.length > 0) {
        out.push(...structuredClone(acts))
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// 24. Corpseberry Cultivator — Forage tracking
// ---------------------------------------------------------------------------
export function recordForageThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return
  const bucket = ensureTurnBucket(turnState, FORAGED_THIS_TURN_KEY, () => ({ bySeat: {} }))
  if (!bucket) return
  bucket.bySeat = { ...bucket.bySeat, [seatId]: (bucket.bySeat[seatId] ?? 0) + 1 }
}

// ---------------------------------------------------------------------------
// 25. Fasting — Optional skip draw step static check
// ---------------------------------------------------------------------------
export function findOptionalSkipDrawStepSources(seats, turnState, activeSeatId, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(activeSeatId) || typeof cardHasRuleFn !== 'function') return []
  const seat = seats.find((s) => s.id === activeSeatId && !s.isEliminated)
  if (!seat) return []
  const out = []
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'optionalSkipDrawStepGainTwoLife', seats, turnState) === true
      && !hasLostFn?.(perm, seats, turnState)) {
      out.push(perm)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// 26. Unpredictable Cyclone — Cycling draw replacement check
// ---------------------------------------------------------------------------
export function hasUnpredictableCycloneReplacement(seats, turnState, cyclerSeatId, cycledCardId, cycledCardTypeLine, cardHasRuleFn, hasLostFn = null) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(cyclerSeatId) || typeof cardHasRuleFn !== 'function') return null
  if (/\bLand\b/i.test(String(cycledCardTypeLine ?? ''))) return null
  const seat = seats.find((s) => s.id === cyclerSeatId && !s.isEliminated)
  if (!seat) return null
  for (const perm of seat.battlefieldCards ?? []) {
    if (perm.id === cycledCardId) continue
    if (cardHasRuleFn(perm, 'cyclingDrawReplacementExileCast', seats, turnState) === true
      && !hasLostFn?.(perm, seats, turnState)) {
      return perm
    }
  }
  return null
}

export function sharesCardType(typeLineA, typeLineB) {
  const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']
  const frontA = String(typeLineA ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  const frontB = String(typeLineB ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return CARD_TYPES.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(frontA) && new RegExp(`\\b${t}\\b`, 'i').test(frontB))
}

// ---------------------------------------------------------------------------
// 27. Non-intrusive map tag for discard event source controller (Psychic Purge)
//     — survives event shallow-copying in withObjectExits while preserving
//     card-discarded event shape for frozen migration snapshots.
// ---------------------------------------------------------------------------
const DISCARD_SOURCE_CONTROLLER_BY_CARD_ID = new Map()

export function tagDiscardEventSourceController(event, controllerSeatId) {
  if (event && typeof event.cardId === 'string' && Number.isSafeInteger(controllerSeatId)) {
    if (DISCARD_SOURCE_CONTROLLER_BY_CARD_ID.size > 256) DISCARD_SOURCE_CONTROLLER_BY_CARD_ID.clear()
    DISCARD_SOURCE_CONTROLLER_BY_CARD_ID.set(event.cardId, controllerSeatId)
  }
  return event
}

export function getDiscardEventSourceController(event) {
  return event?.type === 'card-discarded' && typeof event.cardId === 'string'
    ? DISCARD_SOURCE_CONTROLLER_BY_CARD_ID.get(event.cardId)
    : undefined
}
