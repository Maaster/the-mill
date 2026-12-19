import { hasPlayerEffect, findPlayerEffects } from '../../rules-state/player-effects.mjs'

// additive engine helpers (general, card-name-free primitives):
// - `maxPerTurn` trigger limits ("This ability triggers only twice each turn").
// - `activatePlayerManaEffect` ("Until end of turn, any time you could activate
//   a mana ability, you may pay 1 life. If you do, add {C}.").
// - `skipTurnToUntap` beginning-of-turn replacement ("If you would begin your
//   turn while this permanent is tapped, you may skip that turn instead. If you
//   do, untap this permanent.").


// Maximum times per turn a triggered ability may trigger, or null if unlimited.
export function triggerLimitMax(ability) {
  if (Number.isSafeInteger(ability?.maxPerTurn) && ability.maxPerTurn >= 2) return ability.maxPerTurn
  if (ability?.oncePerTurn === true) return 1
  return null
}

// Whether a permanent has already reached its per-turn trigger limit for `ability`.
// Handles `maxPerTurn >= 2` (using `triggeredAbilityTurnCounts`) while preserving
// existing `oncePerTurn` tracking.
export function isTriggerTurnLimitReached(card, ability, turnNumber, key, leftBattlefield = false) {
  const max = triggerLimitMax(ability)
  if (!max || !card) return false
  if (max === 1) {
    const spentCurrent = card.triggeredAbilityTurns !== undefined
      ? card.triggeredAbilityTurns[key] === turnNumber
      : card.triggeredAbilityTurnNumber === turnNumber
    if (spentCurrent) return true
    if (leftBattlefield && card.leftWithTriggeredAbilityTurns?.[key] === turnNumber) return true
    return false
  }
  const entry = card.triggeredAbilityTurnCounts?.[key]
  if (entry && entry.turnNumber === turnNumber && entry.count >= max) return true
  if (leftBattlefield) {
    const leftEntry = card.leftWithTriggeredAbilityTurnCounts?.[key]
    if (leftEntry && leftEntry.turnNumber === turnNumber && leftEntry.count >= max) return true
  }
  return false
}

// Record one trigger firing for `ability` on `card` during `turnNumber`.
export function recordTriggerTurnUse(card, ability, turnNumber, key) {
  const max = triggerLimitMax(ability)
  if (!max || !card) return
  if (max === 1) {
    card.triggeredAbilityTurnNumber = turnNumber
    card.triggeredAbilityTurns = { ...(card.triggeredAbilityTurns ?? {}), [key]: turnNumber }
    return
  }
  const prev = card.triggeredAbilityTurnCounts?.[key]
  const count = prev && prev.turnNumber === turnNumber ? prev.count + 1 : 1
  card.triggeredAbilityTurnCounts = {
    ...(card.triggeredAbilityTurnCounts ?? {}),
    [key]: { turnNumber, count },
  }
}

// Activate a player's temporary "pay 1 life: add {C}" mana effect (CR 605.3a, 119.4).
// Callable directly or via `activateManaAbility(seats, turnState, actorSeatId, 'player-mana-effect', ...)`.
export function activatePlayerManaEffect(seats, turnState, actorSeatId, count = 1, options = {}, helpers = {}) {
  if (!turnState?.rulesEnabled || turnState.gameOver) {
    return { ok: false, error: 'Mana abilities are unavailable while the rules engine is disabled.' }
  }
  const askingForManaPayment = turnState?.pendingWardPayment?.payerSeatId === actorSeatId
    || (turnState?.pendingKeywordChoice?.kind === 'effect-decision'
      && turnState.pendingKeywordChoice.decision?.type === 'payCost'
      && turnState.pendingKeywordChoice.chooserSeatId === actorSeatId)
  if (options.duringManaPayment !== true && turnState.prioritySeatId !== actorSeatId && !askingForManaPayment) {
    return { ok: false, error: 'Only the player with priority can activate a mana ability.' }
  }
  const seat = seats.find((item) => item.id === actorSeatId && item.resumeToken && !item.isEliminated)
  if (!seat) return { ok: false, error: 'Only a player still in the game can activate a mana ability.' }
  if (!hasPlayerEffect(turnState, 'payLifeForColorlessMana', actorSeatId)) {
    return { ok: false, error: 'You do not have an active life-for-mana effect this turn.' }
  }
  const amount = Number.isSafeInteger(count) ? count : 1
  if (amount < 1 || amount > 999) {
    return { ok: false, error: 'Choose a positive amount of life to pay.' }
  }
  const playerStatics = typeof helpers.getPlayerStatics === 'function'
    ? helpers.getPlayerStatics(seats, turnState, actorSeatId)
    : {}
  if (playerStatics.lifeTotalCantChange || playerStatics.cantLoseLife) {
    return { ok: false, error: 'Your life total cannot change, so you cannot pay life.' }
  }
  if (!Number.isSafeInteger(seat.lifeTotal) || seat.lifeTotal < amount) {
    return { ok: false, error: `You need at least ${amount} life to pay for that mana ability.` }
  }
  seat.lifeTotal -= amount
  turnState.lifeLostBySeatThisTurn = {
    ...(turnState.lifeLostBySeatThisTurn ?? {}),
    [actorSeatId]: (turnState.lifeLostBySeatThisTurn?.[actorSeatId] ?? 0) + amount,
  }
  turnState.lifeChangedBySeatThisTurn = {
    ...(turnState.lifeChangedBySeatThisTurn ?? {}),
    [actorSeatId]: true,
  }
  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  seat.manaCounters.colorless = Math.min(999, (seat.manaCounters.colorless ?? 0) + amount)
  const events = [{ type: 'life-lost', seatId: actorSeatId, amount }]
  return {
    ok: true,
    cardName: 'Life-for-mana effect',
    manaAdded: { colorless: amount },
    amount,
    lifePaid: amount,
    manaCounters: seat.manaCounters,
    events,
    turnState,
  }
}

// Find a tapped permanent controlled by `seatId` with `skipTurnToUntap` that has
// not yet been declined for this turn transition.
export function findTappedSkipTurnUntapCard(seats, turnState, seatId, declinedCardIds = [], getCardSpellFn, hasLostAllAbilitiesFn) {
  const seat = seats.find((item) => item.id === seatId)
  if (!seat) return null
  const declined = new Set(Array.isArray(declinedCardIds) ? declinedCardIds : [])
  return (seat.battlefieldCards ?? []).find((card) =>
    !card.isFlipped
    && (card.rotation ?? 0) !== 0
    && !declined.has(card.id)
    && getCardSpellFn(card)?.statics?.skipTurnToUntap === true
    && !hasLostAllAbilitiesFn(card, seats, turnState)) ?? null
}

// Program for the optional "skip this turn to untap this permanent" replacement.
export function beginTurnSkipUntapProgram(card) {
  const name = String(card?.name ?? 'this permanent').slice(0, 80)
  return [{
    do: 'may',
    chooser: 'you',
    prompt: `If you would begin your turn while ${name} is tapped, you may skip that turn instead. If you do, untap ${name}.`,
    yesLabel: `Skip turn and untap ${name}`,
    noLabel: 'Take turn',
    then: [
      { op: 'untap', objects: { source: true } },
      { op: 'bindNumber', bind: 'skipTurnAccepted', amount: 1 },
    ],
    else: [
      { op: 'bindNumber', bind: 'skipTurnAccepted', amount: 0 },
    ],
  }]
}

// Additive Triggers, Zone-Move Facts, Damage/Turn History & Event Bindings.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays browser-bundle safe.
// Snapshot-safe per-turn tracking uses an enumerable Symbol on `turnState` so `{ ...turnState }`
// preserves it across step transitions while JSON snapshots remain untouched.


function isCommanderCard(seat, card) {
  if (!seat || !card) return false
  if (card.isCommander === true) return true
  if (seat.commanderCardId && card.id === seat.commanderCardId) return true
  if (seat.partnerCommanderCardId && card.id === seat.partnerCommanderCardId) return true
  if (seat.commanderCard?.id === card.id || seat.partnerCommanderCard?.id === card.id) return true
  return false
}

const P64A_TURN_STATE = Symbol.for('mtg.p64aTurnState')
const P64A_ONCE_PER_OBJECT = Symbol.for('mtg.p64aOncePerObject')
const PROCESSED_EVENTS = new WeakSet()

const CARD_TYPES = [
  'Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant',
  'Kindred', 'Tribal', 'Land', 'Planeswalker', 'Sorcery',
]
const CARD_TYPE_REGEXES = CARD_TYPES.map((t) => new RegExp(`\\b${t}\\b`, 'i'))

const EXILE_EVENT_TYPES = new Set([
  'card-exiled', 'creature-exiled', 'permanent-exiled', 'land-impulse-card-exiled',
])

const EXPLOITED_SEEN = new WeakSet()

function getBucket(turnState, create = false) {
  if (!turnState || typeof turnState !== 'object') return null
  const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1
  const existing = turnState[P64A_TURN_STATE]
  if (existing && existing.turnNumber === turnNumber) return existing
  if (!create || !Object.isExtensible(turnState)) return null
  const fresh = {
    turnNumber,
    lifeAtTurnStart: new Map(),
    attackedWithCommanderSeats: new Set(),
    attackedCreatureIdsBySeat: new Map(), // seatId -> Set<cardId>
    loreCounterPutKeys: new Set(), // `${cardId}\0${exits}`
    creatureTapCounts: new Map(), // `${cardId}\0${exits}` -> count
    tokenCreatedSeats: new Set(),
    discardBatchDoneSeats: new Set(),
    diceRollCounts: new Map(), // seatId -> count
    attackedByAssassin: new Map(), // defenderSeatId -> Set<attackerControllerSeatId>
    playedLandNotFromHandSeats: new Set(),
    castSpellColorsBySeat: new Map(), // seatId -> Set<'W'|'U'|'B'|'R'|'G'>
    plusOneCounterPutBySeat: new Map(), // cardId -> Set<seatId>
    exploitedByCard: new Map(), // exploitedCardId -> { exploiterCardId, exploiterExits }
    abilityResolutionCounts: new Map(), // `${sourceCardId}\0${sourceExits}\0${key}` -> count
    carpetManaAddedKeys: new Set(), // `${sourceCardId}\0${sourceExits}`
    nonartifactSpellsCastBySeat: new Map(), // seatId -> count
    topLibraryOncePerTurnUsedKeys: new Set(), // `${sourceCardId}\0${sourceExits}`
    castSpellNamesBySeat: new Map(), // seatId -> Set<lowercaseName>
  }
  Object.defineProperty(turnState, P64A_TURN_STATE, {
    value: fresh,
    enumerable: true,
    configurable: true,
    writable: true,
  })
  return fresh
}

function getOncePerObjectSet(turnState, create = false) {
  if (!turnState || typeof turnState !== 'object') return null
  const existing = turnState[P64A_ONCE_PER_OBJECT]
  if (existing instanceof Set) return existing
  if (!create || !Object.isExtensible(turnState)) return null
  const fresh = new Set()
  Object.defineProperty(turnState, P64A_ONCE_PER_OBJECT, {
    value: fresh,
    enumerable: true,
    configurable: true,
    writable: true,
  })
  return fresh
}

function findCardInSeats(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) return null
  for (const seat of seats ?? []) {
    for (const zone of ['battlefieldCards', 'exileCards', 'graveyardCards', 'handCards', 'mainDeck']) {
      const hit = (seat[zone] ?? []).find((c) => c?.id === cardId)
      if (hit) return { card: hit, seat, zone }
    }
  }
  return null
}

function isAssassinCard(card, typeLine) {
  const tl = String(typeLine ?? card?.type_line ?? '')
  if (/\bAssassin\b/i.test(tl)) return true
  return Array.isArray(card?.keywords) && card.keywords.some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')
}

export function captureLifeTotalsAtTurnStart(seats, turnState, forceOverwrite = false) {
  const bucket = getBucket(turnState, true)
  if (!bucket || !Array.isArray(seats)) return
  for (const seat of seats) {
    if (!seat || !Number.isSafeInteger(seat.id)) continue
    if (forceOverwrite || !bucket.lifeAtTurnStart.has(seat.id)) {
      const rawLife = seat.lifeTotal ?? seat.life
      const life = Number.isSafeInteger(rawLife) ? rawLife : 0
      bucket.lifeAtTurnStart.set(seat.id, life)
    }
  }
}

export function getSeatLifeAtTurnStart(seats, turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return 0
  const bucket = getBucket(turnState, false)
  if (bucket?.lifeAtTurnStart.has(seatId)) return bucket.lifeAtTurnStart.get(seatId)
  const seat = (seats ?? []).find((s) => s?.id === seatId)
  const rawLife = seat?.lifeTotal ?? seat?.life
  return Number.isSafeInteger(rawLife) ? rawLife : 0
}

export function countCardTypes(typeLine) {
  const left = String(typeLine ?? '').split('//', 1)[0].split('—', 1)[0]
  let count = 0
  let sawKindredOrTribal = false
  for (let i = 0; i < CARD_TYPES.length; i += 1) {
    if (CARD_TYPE_REGEXES[i].test(left)) {
      const t = CARD_TYPES[i]
      if (t === 'Kindred' || t === 'Tribal') {
        if (!sawKindredOrTribal) {
          sawKindredOrTribal = true
          count += 1
        }
      } else {
        count += 1
      }
    }
  }
  return count
}

// Note the mana value of an exiled card on every battlefield permanent with `noteExiledCardManaValue` (Bell Borca).
function noteExiledCardForBellBorca(seats, turnState, card, event, cardHasRuleFn) {
  if (!Array.isArray(seats) || !turnState || typeof cardHasRuleFn !== 'function') return
  if (event?.isToken === true || card?.isToken === true) return
  const mv = card?.faceDown === true || card?.isFaceDown === true
    ? 0
    : (Number.isSafeInteger(card?.cmc) ? Math.max(0, card.cmc)
      : Number.isSafeInteger(event?.manaValue) ? Math.max(0, event.manaValue) : 0)
  const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1
  for (const seat of seats) {
    for (const perm of seat?.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'noteExiledCardManaValue', seats, turnState) !== true) continue
      const exits = perm.battlefieldExits ?? 0
      const cur = perm.p64aNotedExileMvThisTurn
      const prevMax = cur && cur.turnNumber === turnNumber && cur.exits === exits ? cur.max : 0
      if (!cur || cur.turnNumber !== turnNumber || cur.exits !== exits || mv > prevMax) {
        perm.p64aNotedExileMvThisTurn = { turnNumber, exits, max: Math.max(prevMax, mv) }
      }
    }
  }
}

export function getBellBorcaNotedPower(card, turnState) {
  if (!card || !turnState) return 0
  const noted = card.p64aNotedExileMvThisTurn
  if (!noted) return 0
  const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1
  const exits = card.battlefieldExits ?? 0
  if (noted.turnNumber !== turnNumber || noted.exits !== exits) return 0
  return Number.isSafeInteger(noted.max) && noted.max > 0 ? noted.max : 0
}

// Called from recordTurnHistory so every game event populates per-turn trackers.
export function recordP64aTurnEvents(seats, turnState, events, { deriveCardCharacteristics, cardHasRule } = {}) {
  if (!turnState || !Array.isArray(seats)) return
  const bucket = getBucket(turnState, true)
  if (!bucket) return
  // Ensure turn-start life totals are captured at least once per turn before life changes.
  captureLifeTotalsAtTurnStart(seats, turnState, false)
  if (!Array.isArray(events) || events.length === 0) return

  for (const event of events) {
    if (!event || typeof event !== 'object' || PROCESSED_EVENTS.has(event)) continue
    PROCESSED_EVENTS.add(event)

    // 1. Bell Borca: note MV of each card put into exile.
    if (EXILE_EVENT_TYPES.has(event.type) || (event.type === 'card-moved' && event.to === 'exile')) {
      const found = findCardInSeats(seats, event.cardId)
      noteExiledCardForBellBorca(seats, turnState, found?.card ?? event.cardSnapshot ?? null, event, cardHasRule)
    }

    // 2. Neriv, Boros Strike-Captain, Ramses: track attackers this turn.
    if (event.type === 'creature-attacks' && typeof event.cardId === 'string' && Number.isSafeInteger(event.seatId)) {
      const attackerSeat = seats.find((s) => s.id === event.seatId)
      const attackerCard = attackerSeat?.battlefieldCards?.find((c) => c.id === event.cardId)
      if (attackerCard) {
        let attackedSet = bucket.attackedCreatureIdsBySeat.get(event.seatId)
        if (!attackedSet) {
          attackedSet = new Set()
          bucket.attackedCreatureIdsBySeat.set(event.seatId, attackedSet)
        }
        attackedSet.add(event.cardId)
        if (isCommanderCard(attackerSeat, attackerCard)) {
          bucket.attackedWithCommanderSeats.add(event.seatId)
        }
        const chars = typeof deriveCardCharacteristics === 'function'
          ? deriveCardCharacteristics(attackerCard, turnState.continuousEffects ?? [], seats, turnState)
          : null
        if (isAssassinCard(attackerCard, chars?.typeLine)) {
          const defSeatId = Number.isSafeInteger(event.defenderSeatId) ? event.defenderSeatId
            : Number.isSafeInteger(event.targetSeatId) ? event.targetSeatId : null
          // Ramses: "attacked this turn by an Assassin you controlled" — direct player attacks (not PW/Battle).
          if (Number.isSafeInteger(defSeatId) && !event.targetCardId) {
            let controllers = bucket.attackedByAssassin.get(defSeatId)
            if (!controllers) {
              controllers = new Set()
              bucket.attackedByAssassin.set(defSeatId, controllers)
            }
            controllers.add(event.seatId)
          }
        }
      }
    }

    // 3. Summon: Brynhildr & Kid Loki: track lore counters & +1/+1 counters put this turn.
    if (event.type === 'counter-added' && typeof event.cardId === 'string' && Number.isSafeInteger(event.amount) && event.amount > 0) {
      const found = findCardInSeats(seats, event.cardId)
      const exits = found?.card?.battlefieldExits ?? 0
      if (String(event.counterType ?? '').toLowerCase() === 'lore') {
        bucket.loreCounterPutKeys.add(`${event.cardId}\0${exits}`)
      }
      if (event.counterType === '+1/+1') {
        const putterSeatId = Number.isSafeInteger(event.putBySeatId) ? event.putBySeatId
          : Number.isSafeInteger(event.seatId) ? event.seatId : found?.seat?.id
        if (Number.isSafeInteger(putterSeatId)) {
          let putters = bucket.plusOneCounterPutBySeat.get(event.cardId)
          if (!putters) {
            putters = new Set()
            bucket.plusOneCounterPutBySeat.set(event.cardId, putters)
          }
          putters.add(putterSeatId)
        }
      }
    }

    // 4. Spider-Man 2099: played a land from anywhere other than hand this turn.
    if ((event.type === 'land-played' || (event.type === 'permanent-entered' && event.playedAsLand === true))
      && Number.isSafeInteger(event.seatId)) {
      const origin = event.castOriginZone ?? event.sourceZone
      if (typeof origin === 'string' && origin !== 'hand') {
        bucket.playedLandNotFromHandSeats.add(event.seatId)
      }
    }

    // 5. Veil of Summer, Fifteenth Doctor, Medomai's Prophecy: track spell-cast colors, nonartifact count, and names.
    if (event.type === 'spell-cast' && Number.isSafeInteger(event.seatId)) {
      const colors = Array.isArray(event.spellColors) ? event.spellColors
        : Array.isArray(event.stackObjectSnapshot?.cardSnapshot?.colors) ? event.stackObjectSnapshot.cardSnapshot.colors : []
      if (colors.length > 0) {
        let colorSet = bucket.castSpellColorsBySeat.get(event.seatId)
        if (!colorSet) {
          colorSet = new Set()
          bucket.castSpellColorsBySeat.set(event.seatId, colorSet)
        }
        for (const c of colors) colorSet.add(String(c).toUpperCase())
      }
      const spellTypeLine = String(event.spellType ?? event.stackObjectSnapshot?.cardSnapshot?.type_line ?? '')
      if (!/\bArtifact\b/i.test(spellTypeLine)) {
        bucket.nonartifactSpellsCastBySeat.set(event.seatId, (bucket.nonartifactSpellsCastBySeat.get(event.seatId) ?? 0) + 1)
      }
      const spellFrom = event.castOriginZone ?? event.castFromZone ?? event.fromZone ?? event.sourceZone
      if (typeof spellFrom === 'string' && spellFrom !== 'hand') {
        bucket.playedLandNotFromHandSeats.add(event.seatId)
      }
      const spellName = String(event.cardName ?? event.stackObjectSnapshot?.cardSnapshot?.name ?? '').trim().toLowerCase()
      if (spellName) {
        let nameSet = bucket.castSpellNamesBySeat.get(event.seatId)
        if (!nameSet) {
          nameSet = new Set()
          bucket.castSpellNamesBySeat.set(event.seatId, nameSet)
        }
        nameSet.add(spellName)
      }
    }

    // 6. Silumgar Scavenger: record exploit pair.
    if (event.type === 'creature-exploited' && typeof event.exploitedCardId === 'string') {
      const exploiterId = event.sourceCardId ?? event.cardId
      if (typeof exploiterId === 'string' && !EXPLOITED_SEEN.has(event)) {
        EXPLOITED_SEEN.add(event)
        const exploiter = findCardInSeats(seats, exploiterId)
        bucket.exploitedByCard.set(event.exploitedCardId, {
          exploiterCardId: exploiterId,
          exploiterExits: exploiter?.card?.battlefieldExits ?? 0,
        })
      }
    }
  }
}

export function notePlusOneCounterPutThisTurn(turnState, cardId, putterSeatId) {
  if (!turnState || typeof cardId !== 'string' || !Number.isSafeInteger(putterSeatId)) return
  const bucket = getBucket(turnState, true)
  if (!bucket) return
  let putters = bucket.plusOneCounterPutBySeat.get(cardId)
  if (!putters) {
    putters = new Set()
    bucket.plusOneCounterPutBySeat.set(cardId, putters)
  }
  putters.add(putterSeatId)
}

export function hasPutPlusOneCounterOnCardThisTurn(turnState, cardId, seatId) {
  if (!turnState || typeof cardId !== 'string' || !Number.isSafeInteger(seatId)) return false
  const bucket = getBucket(turnState, false)
  return Boolean(bucket?.plusOneCounterPutBySeat.get(cardId)?.has(seatId))
}

export function seatAttackedWithCommanderThisTurn(turnState, seatId) {
  const bucket = getBucket(turnState, false)
  return Boolean(bucket?.attackedWithCommanderSeats.has(seatId))
}

export function seatAttackedWithAtLeastCreaturesThisTurn(turnState, seatId, minCount) {
  const bucket = getBucket(turnState, false)
  const set = bucket?.attackedCreatureIdsBySeat.get(seatId)
  return Boolean(set && set.size >= minCount)
}

export function loreCounterPutOnSourceThisTurn(turnState, cardId, exits = 0) {
  const bucket = getBucket(turnState, false)
  return Boolean(bucket?.loreCounterPutKeys.has(`${cardId}\0${exits}`))
}

export function seatPlayedLandNotFromHandThisTurn(turnState, seatId) {
  const bucket = getBucket(turnState, false)
  return Boolean(bucket?.playedLandNotFromHandSeats.has(seatId))
}

export function opponentCastSpellOfColorsThisTurn(seats, turnState, seatId, colors = []) {
  const bucket = getBucket(turnState, false)
  if (!bucket || !Array.isArray(colors) || colors.length === 0) return false
  const wanted = colors.map((c) => String(c).toUpperCase())
  for (const seat of seats ?? []) {
    if (!seat || seat.id === seatId) continue
    const cast = bucket.castSpellColorsBySeat.get(seat.id)
    if (cast && wanted.some((w) => cast.has(w))) return true
  }
  return false
}

export function wasAttackedByAssassinThisTurn(turnState, defenderSeatId, attackerControllerSeatId) {
  const bucket = getBucket(turnState, false)
  return Boolean(bucket?.attackedByAssassin.get(defenderSeatId)?.has(attackerControllerSeatId))
}

export function wasExploitedBySourceThisTurn(turnState, diedCardId, sourceCardId, sourceExits = 0) {
  const bucket = getBucket(turnState, false)
  const pair = bucket?.exploitedByCard.get(diedCardId)
  return Boolean(pair && pair.exploiterCardId === sourceCardId && pair.exploiterExits === sourceExits)
}

export function recordCreatureTapThisTurn(turnState, cardId, exits = 0) {
  const bucket = getBucket(turnState, true)
  if (!bucket || typeof cardId !== 'string') return 1
  const key = `${cardId}\0${exits}`
  const next = (bucket.creatureTapCounts.get(key) ?? 0) + 1
  bucket.creatureTapCounts.set(key, next)
  return next
}

export function getCreatureTapCountThisTurn(turnState, cardId, exits = 0) {
  const bucket = getBucket(turnState, false)
  return bucket?.creatureTapCounts.get(`${cardId}\0${exits}`) ?? 0
}

export function claimFirstTokenBatchThisTurn(turnState, seatId) {
  const bucket = getBucket(turnState, true)
  if (!bucket || !Number.isSafeInteger(seatId)) return false
  if (bucket.tokenCreatedSeats.has(seatId)) return false
  bucket.tokenCreatedSeats.add(seatId)
  return true
}

export function hasCreatedTokenThisTurn(turnState, seatId) {
  const bucket = getBucket(turnState, false)
  return Boolean(bucket?.tokenCreatedSeats.has(seatId))
}

export function claimFirstDiscardBatchThisTurn(turnState, seatId) {
  const bucket = getBucket(turnState, true)
  if (!bucket || !Number.isSafeInteger(seatId)) return false
  if (bucket.discardBatchDoneSeats.has(seatId)) return false
  bucket.discardBatchDoneSeats.add(seatId)
  return true
}

export function recordDiceRollOrdinalThisTurn(turnState, seatId, count = 1) {
  const bucket = getBucket(turnState, true)
  if (!bucket || !Number.isSafeInteger(seatId)) return { prev: 0, next: count }
  const prev = bucket.diceRollCounts.get(seatId) ?? 0
  const next = prev + Math.max(1, count)
  bucket.diceRollCounts.set(seatId, next)
  return { prev, next }
}

export function incrementAbilityResolutionCountThisTurn(turnState, sourceCardId, sourceExits = 0, abilityKey = '0') {
  const bucket = getBucket(turnState, true)
  if (!bucket || typeof sourceCardId !== 'string') return 1
  const key = `${sourceCardId}\0${sourceExits}\0${abilityKey}`
  const next = (bucket.abilityResolutionCounts.get(key) ?? 0) + 1
  bucket.abilityResolutionCounts.set(key, next)
  return next
}

export function getAbilityResolutionCountThisTurn(turnState, sourceCardId, sourceExits = 0, abilityKey = '0') {
  const bucket = getBucket(turnState, false)
  return bucket?.abilityResolutionCounts.get(`${sourceCardId}\0${sourceExits}\0${abilityKey}`) ?? 0
}

export function markCarpetManaAddedThisTurn(turnState, sourceCardId, sourceExits = 0) {
  const bucket = getBucket(turnState, true)
  if (bucket && typeof sourceCardId === 'string') bucket.carpetManaAddedKeys.add(`${sourceCardId}\0${sourceExits}`)
}

export function hasCarpetManaAddedThisTurn(turnState, sourceCardId, sourceExits = 0) {
  const bucket = getBucket(turnState, false)
  return Boolean(bucket?.carpetManaAddedKeys.has(`${sourceCardId}\0${sourceExits}`))
}

export function hasAbilityTriggeredOnceForObject(turnState, cardId, exits = 0, abilityKey = '0') {
  const set = getOncePerObjectSet(turnState, false)
  return Boolean(set?.has(`${cardId}\0${exits}\0${abilityKey}`))
}

export function markAbilityTriggeredOnceForObject(turnState, cardId, exits = 0, abilityKey = '0') {
  const set = getOncePerObjectSet(turnState, true)
  if (set && typeof cardId === 'string') set.add(`${cardId}\0${exits}\0${abilityKey}`)
}

export function getNonartifactSpellsCastThisTurn(turnState, seatId) {
  const bucket = getBucket(turnState, false)
  return bucket?.nonartifactSpellsCastBySeat.get(seatId) ?? 0
}

export function hasSeatCastCardNameThisTurn(turnState, seatId, cardName) {
  const bucket = getBucket(turnState, false)
  if (!bucket || !Number.isSafeInteger(seatId) || typeof cardName !== 'string') return false
  return Boolean(bucket.castSpellNamesBySeat.get(seatId)?.has(cardName.trim().toLowerCase()))
}

export function isTopLibraryCastUsedThisTurn(turnState, sourceCardId, sourceExits = 0) {
  const bucket = getBucket(turnState, false)
  return Boolean(bucket?.topLibraryOncePerTurnUsedKeys.has(`${sourceCardId}\0${sourceExits}`))
}

export function markTopLibraryCastUsedThisTurn(turnState, sourceCardId, sourceExits = 0) {
  const bucket = getBucket(turnState, true)
  if (bucket && typeof sourceCardId === 'string') bucket.topLibraryOncePerTurnUsedKeys.add(`${sourceCardId}\0${sourceExits}`)
}

export function p64aExilePlayConditionHolds(turnState, card, actorSeatId) {
  const perm = card?.p64aExilePlayCondition
  if (!perm || perm.controllerSeatId !== actorSeatId) return false
  if (perm.kind === 'attackedWithCommander') {
    return seatAttackedWithCommanderThisTurn(turnState, actorSeatId)
  }
  if (perm.kind === 'attackedWithThreeCreatures') {
    return seatAttackedWithAtLeastCreaturesThisTurn(turnState, actorSeatId, 3)
  }
  if (perm.kind === 'loreCounterPutOnSource') {
    return loreCounterPutOnSourceThisTurn(turnState, perm.sourceCardId, perm.sourceExits ?? 0)
  }
  return false
}

export function isPowerUpBlockedThisTurn(turnState) {
  return turnState?.noPowerUpAbilitiesThisTurn === true
}

const COLOR_CODE = { W: 'W', WHITE: 'W', U: 'U', BLUE: 'U', B: 'B', BLACK: 'B', R: 'R', RED: 'R', G: 'G', GREEN: 'G' }
function normColor(c) {
  return COLOR_CODE[String(c ?? '').trim().toUpperCase()] ?? String(c ?? '').trim().toUpperCase()
}

export function hasPlayerHexproofFromColorsThisTurn(turnState, seatId, colors = []) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const effects = findPlayerEffects(turnState, 'hexproofFromColors', seatId)
  if (effects.length === 0) return false
  const srcColors = colors.map(normColor)
  return effects.some((eff) => Array.isArray(eff.colors) && eff.colors.some((c) => srcColors.includes(normColor(c))))
}

export function hasCreaturesCantBeTargetedByColorSpellsThisTurn(turnState, seatId, colors = []) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const effects = findPlayerEffects(turnState, 'creaturesCantBeTargetedByColorSpells', seatId)
  if (effects.length === 0) return false
  const srcColors = colors.map(normColor)
  return effects.some((eff) => Array.isArray(eff.colors) && eff.colors.some((c) => srcColors.includes(normColor(c))))
}

export function isSpellUncounterableByColorSpellThisTurn(turnState, seatId, counteringSpellColors = []) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const effects = findPlayerEffects(turnState, 'uncounterableByColorSpells', seatId)
  if (effects.length === 0) return false
  const srcColors = counteringSpellColors.map(normColor)
  return effects.some((eff) => Array.isArray(eff.colors) && eff.colors.some((c) => srcColors.includes(normColor(c))))
}

export function recordExploitPairThisTurn(turnState, exploitedCardId, exploiterCardId, exploiterExits = 0) {
  const bucket = getBucket(turnState, true)
  if (!bucket || typeof exploitedCardId !== 'string' || typeof exploiterCardId !== 'string') return
  bucket.exploitedByCard.set(exploitedCardId, { exploiterCardId, exploiterExits })
}

export function hasLandPlayedNotFromHandOrSpellNotFromHandThisTurn(turnState, seatId) {
  if (seatPlayedLandNotFromHandThisTurn(turnState, seatId)) return true
  const castHistory = turnState?.spellsCastThisTurn ?? []
  return castHistory.some((entry) => entry?.seatId === seatId
    && typeof (entry.castOriginZone ?? entry.sourceZone) === 'string'
    && (entry.castOriginZone ?? entry.sourceZone) !== 'hand')
}
