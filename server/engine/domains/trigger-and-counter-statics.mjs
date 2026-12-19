import { getCounterAmount } from '../../rules-state/rules-counters.mjs'

// Event Triggers, Turn Facts, Counter Variants & Granted Abilities.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` remains browser-bundle safe.
// Snapshot-safe per-turn and cross-turn tracking uses enumerable Symbols on `turnState` so `{ ...turnState }`
// preserves them across step transitions while JSON snapshots stay untouched.


const P65A_TURN_STATE = Symbol.for('mtg.p65aTurnState')
const P65A_GAME_HISTORY = Symbol.for('mtg.p65aGameHistory')
const PROCESSED_EVENTS = new WeakSet()
const DESTROY_EVENT_META = new WeakMap()

export function noteDestroyEventMeta(event, meta) {
  if (!event || typeof event !== 'object' || !meta) return
  DESTROY_EVENT_META.set(event, { ...(DESTROY_EVENT_META.get(event) ?? {}), ...meta })
}

export function getDestroyEventMeta(event) {
  return (event && typeof event === 'object') ? (DESTROY_EVENT_META.get(event) ?? null) : null
}

const COLOR_MAP = {
  white: 'W', w: 'W',
  blue: 'U', u: 'U',
  black: 'B', b: 'B',
  red: 'R', r: 'R',
  green: 'G', g: 'G',
}

const DEATH_MASK_FIXED_KEYWORDS = Object.freeze([
  'Flying',
  'Fear',
  'First strike',
  'Double strike',
  'Haste',
  'Trample',
])

const LEFT_BATTLEFIELD_TYPES = new Set([
  'creature-died',
  'permanent-destroyed',
  'permanent-sacrificed',
  'permanent-exiled',
  'creature-exiled',
  'permanent-left-battlefield',
  'permanent-returned-to-hand',
  'permanent-returned',
  'aura-put-into-graveyard',
  'permanent-put-into-command-zone',
])

function cardTypeLine(card, derived = null) {
  return String(derived?.typeLine ?? card?.type_line ?? '')
}

function isCreatureType(typeLine) {
  return /\bCreature\b/i.test(typeLine ?? '')
}

function isArtifactType(typeLine) {
  return /\bArtifact\b/i.test(typeLine ?? '')
}

function isLandType(typeLine) {
  return /\bLand\b/i.test(String(typeLine ?? '').split('—', 1)[0])
}

function isInstantOrSorceryType(typeLine) {
  const left = String(typeLine ?? '').split('—', 1)[0]
  return /\b(?:Instant|Sorcery)\b/i.test(left)
}

function hasSubtype(typeLine, subtype, derived = null) {
  if (derived?.allCreatureTypes === true && !['Saga', 'Aura', 'Equipment', 'Vehicle', 'Curse', 'Swamp', 'Island', 'Plains', 'Mountain', 'Forest'].includes(subtype)) {
    return true
  }
  const right = String(typeLine ?? '').split(/\s+[—-]\s+/)[1] ?? ''
  return right.split(/\s+/).some((s) => s.toLowerCase() === subtype.toLowerCase())
}

function isChangeling(card) {
  return Array.isArray(card?.keywords) && card.keywords.some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling')
}

function isCommanderOwnedBySeat(card, ownerSeatId, seat) {
  if (!card || !seat || seat.id !== ownerSeatId) return false
  if (card.isCommander === true && (card.ownerSeatId ?? ownerSeatId) === ownerSeatId) return true
  if (seat.commanderCardId && card.id === seat.commanderCardId) return true
  if (seat.partnerCommanderCardId && card.id === seat.partnerCommanderCardId) return true
  if (seat.commanderCard?.id === card.id || seat.partnerCommanderCard?.id === card.id) return true
  return false
}

function extractManaCost(spell) {
  if (!spell || typeof spell !== 'object') return null
  const raw = spell.manaCost ?? spell.cost?.mana ?? spell.cost
  if (!raw || typeof raw !== 'object') return null
  const out = {}
  for (const [k, v] of Object.entries(raw)) {
    if (['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless'].includes(k) && Number.isSafeInteger(v) && v >= 0) {
      out[k] = v
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

function getGameHistory(turnState, create = false) {
  if (!turnState || typeof turnState !== 'object') return null
  const existing = turnState[P65A_GAME_HISTORY]
  if (existing && typeof existing === 'object') return existing
  if (!create || !Object.isExtensible(turnState)) return null
  const fresh = {
    seq: 1,
    upkeepSeq: 0,
    lastUpkeepSeqBySeat: new Map(), // seatId -> upkeepSeq before current upkeep
    currentUpkeepSeqBySeat: new Map(), // seatId -> upkeepSeq of most recent upkeep
    lastTurnEndedSeqBySeat: new Map(), // seatId -> seq when that seat's last turn ended
    creaturesEnteredByTurn: new Map(), // turnNumber -> Map<seatId, Array<{ cardId, exits }>>
    enteredSeqByCard: new Map(), // `${cardId}\0${exits}` -> seq
    permanentCombatSeq: new Map(), // `${cardId}\0${exits}` -> { attacked, blocked, wasBlocked }
  }
  Object.defineProperty(turnState, P65A_GAME_HISTORY, {
    value: fresh,
    enumerable: true,
    configurable: true,
    writable: true,
  })
  return fresh
}

function getTurnBucket(turnState, create = false) {
  if (!turnState || typeof turnState !== 'object') return null
  const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1
  const existing = turnState[P65A_TURN_STATE]
  if (existing && existing.turnNumber === turnNumber) return existing
  if (!create || !Object.isExtensible(turnState)) return null
  const fresh = {
    turnNumber,
    untappedLandsAtTurnStart: new Map(), // seatId -> count
    investigatedSeats: new Set(), // seatId
    dragonSpellsCastBySeat: new Map(), // seatId -> count
    playersWhoDiscarded: new Set(), // seatId
    discardedOrCycledCardIdsBySeat: new Map(), // seatId -> Set<cardId>
    activatedAbilityFromGraveyardSeats: new Set(), // seatId
    totalSpellsCastThisTurn: 0,
    maxSingleDamageEvent: 0,
    artifactDamageToSeat: new Map(), // seatId -> total amount
    permanentsLeftBattlefield: false,
    drawnInHandCardIdsBySeat: new Map(), // seatId -> Set<cardId>
    blocksByBlocker: new Map(), // blockerCardId -> Map<attackerCardId, { attackerControllerSeatId, attackerExits }>
    sharaeTappedOpponentSeats: new Set(), // seatId (for once-per-turn tracking if needed)
    witheringWispsActivations: new Map(), // `${cardId}\0${exits}` -> count
  }
  Object.defineProperty(turnState, P65A_TURN_STATE, {
    value: fresh,
    enumerable: true,
    configurable: true,
    writable: true,
  })
  return fresh
}

// ============================================================================
// 1. Turn Start / End / Upkeep Snapshots (#18, #74, #79, #85, #88)
// ============================================================================

export function captureUntappedLandsAtTurnStart(seats, turnState, forceOverwrite = false) {
  const bucket = getTurnBucket(turnState, true)
  if (!bucket || !Array.isArray(seats)) return
  for (const seat of seats) {
    if (!seat || !Number.isSafeInteger(seat.id)) continue
    if (!forceOverwrite && bucket.untappedLandsAtTurnStart.has(seat.id)) continue
    let count = 0
    for (const perm of seat.battlefieldCards ?? []) {
      if (!perm) continue
      if ((perm.rotation ?? 0) !== 0) continue
      if (isLandType(cardTypeLine(perm))) count += 1
    }
    bucket.untappedLandsAtTurnStart.set(seat.id, count)
  }
}

export function getUntappedLandsAtTurnStart(seats, turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return 0
  const bucket = getTurnBucket(turnState, false)
  if (bucket?.untappedLandsAtTurnStart.has(seatId)) {
    return bucket.untappedLandsAtTurnStart.get(seatId)
  }
  const seat = (seats ?? []).find((s) => s?.id === seatId)
  if (!seat) return 0
  return (seat.battlefieldCards ?? []).filter((p) => p && (p.rotation ?? 0) === 0 && isLandType(cardTypeLine(p))).length
}

export function noteSeatTurnEnded(turnState, endingSeatId) {
  if (!turnState || !Number.isSafeInteger(endingSeatId)) return
  const hist = getGameHistory(turnState, true)
  if (!hist) return
  hist.seq += 1
  hist.lastTurnEndedSeqBySeat.set(endingSeatId, hist.seq)
}

export function noteSeatUpkeepBegan(turnState, activeSeatId) {
  if (!turnState || !Number.isSafeInteger(activeSeatId)) return
  const hist = getGameHistory(turnState, true)
  if (!hist) return
  const prev = hist.currentUpkeepSeqBySeat.get(activeSeatId) ?? 0
  hist.lastUpkeepSeqBySeat.set(activeSeatId, prev)
  hist.upkeepSeq += 1
  hist.currentUpkeepSeqBySeat.set(activeSeatId, hist.upkeepSeq)
}

export function notePermanentEnteredSeq(turnState, card) {
  if (!turnState || !card?.id || typeof card !== 'object') return
  const hist = getGameHistory(turnState, true)
  if (!hist) return
  const key = `${card.id}\0${card.battlefieldExits ?? 0}`
  if (hist.enteredSeqByCard.has(key)) return
  hist.seq += 1
  hist.enteredSeqByCard.set(key, hist.seq)
}

export function didCreatureEnterSinceSeatLastTurnEnded(turnState, card, casterSeatId) {
  if (!turnState || !card?.id || !Number.isSafeInteger(casterSeatId)) return false
  const hist = getGameHistory(turnState, false)
  const key = `${card.id}\0${card.battlefieldExits ?? 0}`
  const enteredSeq = hist?.enteredSeqByCard.get(key)
  const lastEnded = hist?.lastTurnEndedSeqBySeat.get(casterSeatId)
  if (Number.isSafeInteger(lastEnded)) {
    if (Number.isSafeInteger(enteredSeq)) {
      return enteredSeq > lastEnded
    }
    return false
  }
  // If caster hasn't ended a turn yet this game, any permanent that entered this game entered since then.
  if (Number.isSafeInteger(enteredSeq)) return true
  if (Number.isSafeInteger(card.enteredTurnNumber)) return true
  return false
}

export function hadAnotherCreatureEnterLastTurn(turnState, seatId, sourceCardId, sourceExits = 0) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1
  if (turnNumber <= 1) return false
  const hist = getGameHistory(turnState, false)
  const prevMap = hist?.creaturesEnteredByTurn.get(turnNumber - 1)
  const list = prevMap?.get(seatId)
  if (!Array.isArray(list) || list.length === 0) return false
  return list.some((entry) => entry.cardId !== sourceCardId || entry.exits !== sourceExits)
}

export function permanentCombatActivitySinceUpkeep(turnState, card, seatId, mode) {
  if (!turnState || !card?.id || !Number.isSafeInteger(seatId)) return false
  const hist = getGameHistory(turnState, false)
  if (!hist) return false
  const prevUpkeep = hist.lastUpkeepSeqBySeat.get(seatId) ?? 0
  const key = `${card.id}\0${card.battlefieldExits ?? 0}`
  const rec = hist.permanentCombatSeq.get(key)
  if (!rec) return false
  if (mode === 'attackedOrBlocked') {
    return (rec.attacked ?? -1) > prevUpkeep || (rec.blocked ?? -1) > prevUpkeep
  }
  if (mode === 'blockedOrWasBlocked') {
    return (rec.blocked ?? -1) > prevUpkeep || (rec.wasBlocked ?? -1) > prevUpkeep
  }
  return false
}

// ============================================================================
// 2. Per-Turn Event Recording (called from recordTurnHistory)
// ============================================================================

export function recordP65aTurnEvents(seats, turnState, events, { deriveCardCharacteristics } = {}) {
  if (!turnState || !Array.isArray(seats)) return
  const bucket = getTurnBucket(turnState, true)
  const hist = getGameHistory(turnState, true)
  if (!bucket || !hist) return
  captureUntappedLandsAtTurnStart(seats, turnState, false)
  if (!Array.isArray(events) || events.length === 0) return

  const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 1

  for (const event of events) {
    if (!event || typeof event !== 'object' || PROCESSED_EVENTS.has(event)) continue
    PROCESSED_EVENTS.add(event)

    // Upkeep tracking for Wiitigo / Shape of the Wiitigo
    if (event.type === 'turn-upkeep-begins' && Number.isSafeInteger(event.seatId)) {
      noteSeatUpkeepBegan(turnState, event.seatId)
    }

    // Permanent entered: Ephara (previous turn) & Premature Burial (enteredSeq)
    if (event.type === 'permanent-entered' && typeof event.cardId === 'string') {
      const holder = seats.find((s) => (s.battlefieldCards ?? []).some((c) => c.id === event.cardId))
      const card = holder?.battlefieldCards.find((c) => c.id === event.cardId)
      if (card) {
        notePermanentEnteredSeq(turnState, card)
        const chars = typeof deriveCardCharacteristics === 'function'
          ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
          : null
        if (isCreatureType(cardTypeLine(card, chars))) {
          let bySeat = hist.creaturesEnteredByTurn.get(turnNumber)
          if (!bySeat) {
            bySeat = new Map()
            hist.creaturesEnteredByTurn.set(turnNumber, bySeat)
          }
          let arr = bySeat.get(holder.id)
          if (!arr) {
            arr = []
            bySeat.set(holder.id, arr)
          }
          arr.push({ cardId: card.id, exits: card.battlefieldExits ?? 0 })
        }
      }
    }

    // Any permanent left battlefield this turn (Sarevok)
    if (LEFT_BATTLEFIELD_TYPES.has(event.type) && typeof event.cardId === 'string') {
      bucket.permanentsLeftBattlefield = true
    }

    // Discards & Cycling (Azula, Shadow of the Grave)
    if ((event.type === 'card-discarded' || event.type === 'card-cycled') && Number.isSafeInteger(event.seatId)) {
      bucket.playersWhoDiscarded.add(event.seatId)
      if (typeof event.cardId === 'string') {
        let set = bucket.discardedOrCycledCardIdsBySeat.get(event.seatId)
        if (!set) {
          set = new Set()
          bucket.discardedOrCycledCardIdsBySeat.set(event.seatId, set)
        }
        set.add(event.cardId)
      }
    }
    if (event.type === 'cards-discarded' && Number.isSafeInteger(event.seatId)) {
      const ids = Array.isArray(event.cardIds) ? event.cardIds : []
      if (ids.length > 0 || (Number.isSafeInteger(event.count) && event.count > 0)) {
        bucket.playersWhoDiscarded.add(event.seatId)
      }
      if (ids.length > 0) {
        let set = bucket.discardedOrCycledCardIdsBySeat.get(event.seatId)
        if (!set) {
          set = new Set()
          bucket.discardedOrCycledCardIdsBySeat.set(event.seatId, set)
        }
        for (const id of ids) if (typeof id === 'string') set.add(id)
      }
    }

    // Cards drawn this turn in hand (Sylvan Library)
    if (event.type === 'card-drawn' && Number.isSafeInteger(event.seatId) && typeof event.cardId === 'string') {
      let set = bucket.drawnInHandCardIdsBySeat.get(event.seatId)
      if (!set) {
        set = new Set()
        bucket.drawnInHandCardIdsBySeat.set(event.seatId, set)
      }
      set.add(event.cardId)
    }

    // Activated ability of a card in a graveyard (Laboratory Drudge)
    if (event.type === 'activated-ability-activated' && Number.isSafeInteger(event.seatId)
      && (event.sourceZone === 'graveyard' || event.activationZone === 'graveyard')) {
      bucket.activatedAbilityFromGraveyardSeats.add(event.seatId)
    }

    // Damage history: max single damage event (Impact Resonance) & artifact damage to seat (Reverse Polarity)
    if (event.type === 'damage-dealt' && Number.isSafeInteger(event.amount) && event.amount > 0) {
      if (event.amount > bucket.maxSingleDamageEvent) {
        bucket.maxSingleDamageEvent = event.amount
      }
      if (Number.isSafeInteger(event.targetSeatId) && !event.targetCardId) {
        let srcIsArtifact = event.sourceIsArtifact === true
        if (!srcIsArtifact && typeof event.sourceTypeLine === 'string') {
          srcIsArtifact = isArtifactType(event.sourceTypeLine)
        }
        if (!srcIsArtifact && typeof event.sourceCardId === 'string') {
          for (const s of seats) {
            const found = (s.battlefieldCards ?? []).find((c) => c.id === event.sourceCardId)
            if (found) {
              const chars = typeof deriveCardCharacteristics === 'function'
                ? deriveCardCharacteristics(found, turnState.continuousEffects ?? [], seats, turnState)
                : null
              srcIsArtifact = isArtifactType(cardTypeLine(found, chars))
              break
            }
          }
          if (!srcIsArtifact) {
            const lki = (turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === event.sourceCardId)
            if (lki) srcIsArtifact = isArtifactType(lki.characteristics?.typeLine ?? lki.card?.type_line ?? '')
          }
          if (!srcIsArtifact) {
            for (const s of seats) {
              for (const z of ['graveyardCards', 'exileCards', 'handCards']) {
                const found = (s[z] ?? []).find((c) => c.id === event.sourceCardId)
                if (found) {
                  srcIsArtifact = isArtifactType(found.type_line ?? '')
                  break
                }
              }
            }
          }
        }
        if (srcIsArtifact) {
          bucket.artifactDamageToSeat.set(
            event.targetSeatId,
            (bucket.artifactDamageToSeat.get(event.targetSeatId) ?? 0) + event.amount,
          )
        }
      }
    }

    // Combat tracking: Wiitigo, Shape of the Wiitigo, Glyph of Reincarnation
    if (event.type === 'creature-attacks' && typeof event.cardId === 'string') {
      const holder = seats.find((s) => (s.battlefieldCards ?? []).some((c) => c.id === event.cardId))
      const card = holder?.battlefieldCards.find((c) => c.id === event.cardId)
      const key = `${event.cardId}\0${card?.battlefieldExits ?? 0}`
      const rec = hist.permanentCombatSeq.get(key) ?? { attacked: -1, blocked: -1, wasBlocked: -1 }
      rec.attacked = hist.upkeepSeq + 0.5
      hist.permanentCombatSeq.set(key, rec)
    }

    if (event.type === 'creature-blocks' && typeof event.cardId === 'string') {
      const blockerHolder = seats.find((s) => (s.battlefieldCards ?? []).some((c) => c.id === event.cardId))
      const blockerCard = blockerHolder?.battlefieldCards.find((c) => c.id === event.cardId)
      const bKey = `${event.cardId}\0${blockerCard?.battlefieldExits ?? 0}`
      const bRec = hist.permanentCombatSeq.get(bKey) ?? { attacked: -1, blocked: -1, wasBlocked: -1 }
      bRec.blocked = hist.upkeepSeq + 0.5
      hist.permanentCombatSeq.set(bKey, bRec)

      const blockedIds = Array.isArray(event.combatCreatureCardIds)
        ? event.combatCreatureCardIds
        : (typeof event.attackerCardId === 'string' ? [event.attackerCardId] : [])
      let blockedMap = bucket.blocksByBlocker.get(event.cardId)
      if (!blockedMap) {
        blockedMap = new Map()
        bucket.blocksByBlocker.set(event.cardId, blockedMap)
      }
      for (const atkId of blockedIds) {
        if (typeof atkId !== 'string') continue
        const atkHolder = seats.find((s) => (s.battlefieldCards ?? []).some((c) => c.id === atkId))
        const atkCard = atkHolder?.battlefieldCards.find((c) => c.id === atkId)
        const aKey = `${atkId}\0${atkCard?.battlefieldExits ?? 0}`
        const aRec = hist.permanentCombatSeq.get(aKey) ?? { attacked: -1, blocked: -1, wasBlocked: -1 }
        aRec.wasBlocked = hist.upkeepSeq + 0.5
        hist.permanentCombatSeq.set(aKey, aRec)
        if (atkHolder && atkCard) {
          blockedMap.set(atkId, {
            attackerControllerSeatId: atkHolder.id,
            attackerExits: atkCard.battlefieldExits ?? 0,
          })
        }
      }
    }

    if (event.type === 'creature-became-blocked' && typeof event.cardId === 'string') {
      const holder = seats.find((s) => (s.battlefieldCards ?? []).some((c) => c.id === event.cardId))
      const card = holder?.battlefieldCards.find((c) => c.id === event.cardId)
      const aKey = `${event.cardId}\0${card?.battlefieldExits ?? 0}`
      const aRec = hist.permanentCombatSeq.get(aKey) ?? { attacked: -1, blocked: -1, wasBlocked: -1 }
      aRec.wasBlocked = hist.upkeepSeq + 0.5
      hist.permanentCombatSeq.set(aKey, aRec)
    }

    // Dragon spells cast this turn (Acolyte of Bahamut)
    if (event.type === 'spell-cast' && Number.isSafeInteger(event.seatId)) {
      const tl = String(event.spellType ?? event.stackObjectSnapshot?.cardSnapshot?.type_line ?? '')
      const isDragon = hasSubtype(tl, 'Dragon') || isChangeling(event.stackObjectSnapshot?.cardSnapshot)
      if (isDragon) {
        bucket.dragonSpellsCastBySeat.set(event.seatId, (bucket.dragonSpellsCastBySeat.get(event.seatId) ?? 0) + 1)
      }
    }
  }
}

// ============================================================================
// 3. Turn-Fact Queries & Helpers
// ============================================================================

export function claimFirstInvestigateThisTurn(turnState, seatId) {
  const bucket = getTurnBucket(turnState, true)
  if (!bucket || !Number.isSafeInteger(seatId)) return false
  if (bucket.investigatedSeats.has(seatId)) return false
  bucket.investigatedSeats.add(seatId)
  return true
}

export function nextCastSpellOrderThisTurn(turnState) {
  const bucket = getTurnBucket(turnState, true)
  if (!bucket) return 1
  bucket.totalSpellsCastThisTurn += 1
  return bucket.totalSpellsCastThisTurn
}

export function getPlayersWhoDiscardedThisTurnCount(turnState) {
  const bucket = getTurnBucket(turnState, false)
  return bucket ? bucket.playersWhoDiscarded.size : 0
}

export function getDiscardedOrCycledCardIdsThisTurn(turnState, seatId) {
  const bucket = getTurnBucket(turnState, false)
  const set = bucket?.discardedOrCycledCardIdsBySeat.get(seatId)
  return set ? [...set] : []
}

export function getDrawnInHandCardIdsThisTurn(turnState, seatId) {
  const bucket = getTurnBucket(turnState, false)
  const set = bucket?.drawnInHandCardIdsBySeat.get(seatId)
  return set ? [...set] : []
}

export function recordActivatedAbilityFromGraveyard(turnState, seatId) {
  const bucket = getTurnBucket(turnState, true)
  if (bucket && Number.isSafeInteger(seatId)) {
    bucket.activatedAbilityFromGraveyardSeats.add(seatId)
  }
}

export function hasCastOrActivatedFromGraveyardThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return false
  const bucket = getTurnBucket(turnState, false)
  if (bucket?.activatedAbilityFromGraveyardSeats.has(seatId)) return true
  const castHistory = turnState.spellsCastThisTurn ?? []
  for (const entry of castHistory) {
    if (entry?.seatId !== seatId) continue
    const origin = entry.castOriginZone ?? entry.sourceZone
    if (origin === 'graveyard' || origin === 'escape' || origin === 'flashback' || origin === 'harmonize' || origin === 'beamMeUp'
      || origin === 'disturb' || origin === 'aftermath' || origin === 'jumpStart' || origin === 'retrace'
      || origin === 'graveyardPermission') {
      return true
    }
  }
  return false
}

export function getMaxSingleDamageEventThisTurn(turnState) {
  const bucket = getTurnBucket(turnState, false)
  return bucket?.maxSingleDamageEvent ?? 0
}

export function getArtifactDamageToSeatThisTurn(turnState, seatId) {
  const bucket = getTurnBucket(turnState, false)
  return bucket?.artifactDamageToSeat.get(seatId) ?? 0
}

export function didAnyPermanentLeaveBattlefieldThisTurn(turnState) {
  const bucket = getTurnBucket(turnState, false)
  if (bucket?.permanentsLeftBattlefield === true) return true
  const entries = turnState?.turnHistory?.turnNumber === turnState?.turnNumber
    ? (turnState.turnHistory.entries ?? [])
    : []
  return entries.some((e) => e?.event === 'leftBattlefield')
}

export function getCreaturesBlockedByCardThisTurn(turnState, blockerCardId) {
  const bucket = getTurnBucket(turnState, false)
  const map = bucket?.blocksByBlocker.get(blockerCardId)
  if (!map) return []
  return [...map.entries()].map(([attackerCardId, info]) => ({
    attackerCardId,
    attackerControllerSeatId: info.attackerControllerSeatId,
    attackerExits: info.attackerExits,
  }))
}

export function recordBlockedByCardThisTurn(turnState, blockerCardId, attackerCardId, attackerControllerSeatId, attackerExits = 0) {
  const bucket = getTurnBucket(turnState, true)
  if (!bucket || typeof blockerCardId !== 'string' || typeof attackerCardId !== 'string') return
  let map = bucket.blocksByBlocker.get(blockerCardId)
  if (!map) {
    map = new Map()
    bucket.blocksByBlocker.set(blockerCardId, map)
  }
  map.set(attackerCardId, { attackerControllerSeatId, attackerExits })
}

// ============================================================================
// 4. Static / Characteristic / Grant Helpers (O(1) fast-path guarded!)
// ============================================================================

// #26 Acolyte of Bahamut: Commander creatures you own have "The first Dragon spell you cast each turn costs {2} less to cast."
export function getAcolyteOfBahamutReduction(seats, turnState, actorSeatId, card, deps) {
  if (!Array.isArray(seats) || !card || !Number.isSafeInteger(actorSeatId)) return 0
  const tl = cardTypeLine(card)
  if (!hasSubtype(tl, 'Dragon') && !isChangeling(card)) return 0
  const bucket = getTurnBucket(turnState, false)
  if ((bucket?.dragonSpellsCastBySeat.get(actorSeatId) ?? 0) > 0) return 0
  const seat = seats.find((s) => s.id === actorSeatId)
  if (!seat) return 0
  const { cardHasRule, hasLostAllAbilities } = deps
  let total = 0
  for (const cmd of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(cmd, seats, turnState)) continue
    const cmdOwner = seats.find((s) => s.id === (cmd.ownerSeatId ?? actorSeatId))
    if (!cmdOwner || !isCommanderOwnedBySeat(cmd, cmdOwner.id, cmdOwner)) continue
    for (const perm of cmdOwner.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'acolyteOfBahamutBackground', seats, turnState) === true) {
        total += 2
      }
    }
  }
  return total
}

// #35 Inspiring Leader: Commander creatures you own have "Creature tokens you control get +2/+2."
// O(1) fast-path: returns 0 immediately unless `card.isToken === true`.
export function getInspiringLeaderBonus(seats, turnState, card, controllerSeatId, deps) {
  if (!card || card.isToken !== true || !Array.isArray(seats)) return 0
  const controller = seats.find((s) => s.id === controllerSeatId)
  if (!controller) return 0
  const { cardHasRule, hasLostAllAbilities } = deps
  let total = 0
  for (const cmd of controller.battlefieldCards ?? []) {
    if (cmd.isCommander !== true
      && cmd.id !== controller.commanderCardId
      && cmd.id !== controller.partnerCommanderCardId
      && !seats.some((s) => s.commanderCardId === cmd.id || s.partnerCommanderCardId === cmd.id)) {
      continue
    }
    if (hasLostAllAbilities?.(cmd, seats, turnState)) continue
    const cmdOwner = seats.find((s) => s.id === (cmd.ownerSeatId ?? controllerSeatId))
    if (!cmdOwner || !isCommanderOwnedBySeat(cmd, cmdOwner.id, cmdOwner)) continue
    for (const perm of cmdOwner.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'inspiringLeaderBackground', seats, turnState) === true) {
        total += 2
      }
    }
  }
  return total
}

// #30 Death-Mask Duplicant: inherits flying, fear, first strike, double strike, haste, landwalk, protection, trample
// from creature cards exiled with this creature (CR 400.7 exits-matched).
export function getDeathMaskDuplicantKeywords(seats, card) {
  if (!Array.isArray(seats) || !card?.id) return []
  const exits = card.battlefieldExits ?? 0
  const result = []
  const seen = new Set()
  const addKw = (kw) => {
    const key = kw.toLocaleLowerCase('en')
    if (!seen.has(key)) {
      seen.add(key)
      result.push(kw)
    }
  }
  for (const seat of seats) {
    for (const ex of seat.exileCards ?? []) {
      if (ex.exiledWithCardId !== card.id) continue
      if (ex.exiledWithCardExits !== undefined && ex.exiledWithCardExits !== exits) continue
      const kws = Array.isArray(ex.keywords) ? ex.keywords : []
      for (const kw of kws) {
        if (typeof kw !== 'string') continue
        const lower = kw.toLocaleLowerCase('en').trim()
        if (lower.startsWith('protection from ') || lower.endsWith('walk')) {
          addKw(kw.trim())
          continue
        }
        for (const fixed of DEATH_MASK_FIXED_KEYWORDS) {
          if (lower === fixed.toLocaleLowerCase('en')) {
            addKw(fixed)
            break
          }
        }
      }
      const oracle = String(ex.oracle_text ?? '')
      for (const m of oracle.matchAll(/\bProtection from ([^\n.,;()]+)/gi)) {
        addKw(`Protection from ${m[1].trim()}`)
      }
      for (const m of oracle.matchAll(/\b([A-Za-z]+(?: [A-Za-z]+)?landwalk|[A-Za-z]+walk)\b/gi)) {
        const w = m[1].trim()
        if (!/^planeswalk$/i.test(w)) addKw(w[0].toUpperCase() + w.slice(1))
      }
    }
  }
  return result
}

// #31 Djinn Illuminatus (instants & sorceries), #34 Ian Chesterton (Sagas), and granted fixed-cost artifact replicate.
export function getGrantedReplicateCostP65a(seats, turnState, seatId, card, deps) {
  const seat = seats?.find((s) => s.id === seatId)
  if (!seat || !card) return null
  const { cardHasRule, hasLostAllAbilities, getCardSpell, getCardRuleDefinition } = deps
  const tl = cardTypeLine(card)
  const isInstSorc = isInstantOrSorceryType(tl)
  const isSaga = hasSubtype(tl, 'Saga')
  const isArtifact = isArtifactType(tl)
  if (!isInstSorc && !isSaga && !isArtifact) return null
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (isInstSorc && cardHasRule(perm, 'grantsInstantSorceryReplicate', seats, turnState) === true) {
      const baseCost = extractManaCost(getCardSpell?.(card))
      if (baseCost) return structuredClone(baseCost)
    }
    if (isSaga && cardHasRule(perm, 'grantsSagaReplicate', seats, turnState) === true) {
      const baseCost = extractManaCost(getCardSpell?.(card))
      if (baseCost) return structuredClone(baseCost)
    }
    if (isArtifact) {
      const artifactReplicate = getCardRuleDefinition?.(perm)?.grantsArtifactReplicate
      if (artifactReplicate) return structuredClone(artifactReplicate)
    }
  }
  return null
}

// #43 Songcrafter Mage: granted harmonize until end of turn on target instant/sorcery in your graveyard.
export function getGrantedHarmonizeCost(card, turnState, getCardSpell) {
  if (!card || !turnState) return null
  if (!Number.isSafeInteger(card.grantedHarmonizeUntilTurnNumber) || card.grantedHarmonizeUntilTurnNumber !== turnState.turnNumber) return null
  if (!isInstantOrSorceryType(cardTypeLine(card))) return null
  const base = card.grantedHarmonizeManaCost ?? extractManaCost(getCardSpell?.(card))
  return base ? structuredClone(base) : { generic: 0 }
}

// #47 Wire Surgeons: Each artifact creature card in your graveyard has encore (= mana cost).
export function getGrantedEncoreP65a(card, ownerSeatId, seats, turnState, deps) {
  if (!card || !Array.isArray(seats)) return null
  const tl = cardTypeLine(card)
  if (!isArtifactType(tl) || !isCreatureType(tl)) return null
  const owner = seats.find((s) => s.id === ownerSeatId)
  if (!owner) return null
  const { cardHasRule, hasLostAllAbilities, getCardSpell } = deps
  for (const perm of owner.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'grantsArtifactCreatureGraveyardEncore', seats, turnState) === true) {
      const manaCost = extractManaCost(getCardSpell?.(card)) ?? { generic: Number.isSafeInteger(card.cmc) ? card.cmc : 0 }
      return { keyword: 'Encore', sourceZone: 'graveyard', manaCost: structuredClone(manaCost), sorcerySpeed: true }
    }
  }
  return null
}

// #45 The Necrobloom: Land cards in your graveyard have dredge 2.
export function hasNecrobloomDredge(seats, turnState, seatId, card, deps) {
  if (!card || !Array.isArray(seats) || !isLandType(cardTypeLine(card))) return false
  const seat = seats.find((s) => s.id === seatId)
  if (!seat) return false
  const { cardHasRule, hasLostAllAbilities } = deps
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'landsInGraveyardHaveDredge2', seats, turnState) === true) {
      return true
    }
  }
  return false
}

// #49 Zurgo, Thunder's Decree: During your end step, Warrior tokens you control have "This token can't be sacrificed."
export function isZurgoCantSacrifice(seats, turnState, seat, card, deps) {
  if (!card || card.isToken !== true || !seat || !turnState) return false
  if (turnState.activeSeatId !== seat.id) return false
  if (turnState.step !== 'endStep' && turnState.step !== 'end') return false
  const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
  const chars = deriveCharacteristics?.(card, turnState.continuousEffects ?? [], seats, turnState)
  if (!hasSubtype(cardTypeLine(card, chars), 'Warrior', chars) && !isChangeling(card)) return false
  for (const perm of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'zurgoWarriorTokensCantBeSacrificed', seats, turnState) === true) {
      return true
    }
  }
  return false
}

// #28 Cayth, Famed Mechanist: Other nontoken creatures you control have fabricate 1.
export function getGrantedFabricateBonus(seats, turnState, enteringCard, controllerSeatId, deps) {
  if (!enteringCard || enteringCard.isToken === true || !Array.isArray(seats)) return 0
  const controller = seats.find((s) => s.id === controllerSeatId)
  if (!controller) return 0
  const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
  const chars = deriveCharacteristics?.(enteringCard, turnState?.continuousEffects ?? [], seats, turnState)
  if (!isCreatureType(cardTypeLine(enteringCard, chars))) return 0
  let count = 0
  for (const perm of controller.battlefieldCards ?? []) {
    if (perm.id === enteringCard.id) continue
    if (hasLostAllAbilities?.(perm, seats, turnState)) continue
    if (cardHasRule(perm, 'otherNontokenCreaturesHaveFabricate1', seats, turnState) === true) {
      count += 1
    }
  }
  return count
}

// #4 Circu, Dimir Lobotomist: Your opponents can't cast spells with the same name as a card exiled with Circu.
export function hasCircuCastProhibition(seats, turnState, actorSeatId, card, deps) {
  if (!Array.isArray(seats) || !card?.name) return null
  const spellName = String(card.name).trim().toLowerCase()
  if (!spellName) return null
  const { cardHasRule, hasLostAllAbilities } = deps
  for (const seat of seats) {
    if (seat.id === actorSeatId || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'opponentsCantCastLinkedExiledNames', seats, turnState) !== true) continue
      const exits = perm.battlefieldExits ?? 0
      for (const s of seats) {
        for (const ex of s.exileCards ?? []) {
          if (ex.exiledWithCardId !== perm.id) continue
          if (ex.exiledWithCardExits !== undefined && ex.exiledWithCardExits !== exits) continue
          if (String(ex.name ?? '').trim().toLowerCase() === spellName) {
            return `Opponents can't cast spells with the same name as a card exiled with ${perm.name}.`
          }
        }
      }
    }
  }
  return null
}

// #54 Chromatic Armor: Prevent all damage that would be dealt to enchanted creature by sources of the last chosen color.
export function hasChromaticArmorDamagePrevention(seats, turnState, targetCard, sourceCard, sourceChars, deps) {
  if (!Array.isArray(seats) || !targetCard?.id || !sourceCard) return false
  const { cardHasRule, hasLostAllAbilities } = deps
  const srcColors = new Set(
    (sourceChars?.colors ?? sourceCard.colors ?? [])
      .map((c) => COLOR_MAP[String(c ?? '').trim().toLowerCase()])
      .filter(Boolean),
  )
  if (srcColors.size === 0) return false
  for (const seat of seats) {
    for (const aura of seat.battlefieldCards ?? []) {
      if (aura.attachedToCardId !== targetCard.id) continue
      if (hasLostAllAbilities?.(aura, seats, turnState)) continue
      if (cardHasRule(aura, 'chromaticArmorDamagePrevention', seats, turnState) !== true) continue
      const chosen = COLOR_MAP[String(aura.chosenColor ?? aura.chosenManaColor ?? aura.chosenOption ?? '').trim().toLowerCase()]
      if (chosen && srcColors.has(chosen)) return true
    }
  }
  return false
}

// #55 Cocoon & #65 Merseine: Enchanted creature doesn't untap during controller's untap step if this Aura has a <counter> on it.
export function isAuraCounterUntapPrevented(seats, turnState, card, deps) {
  if (!Array.isArray(seats) || !card?.id) return false
  const { cardHasRule, hasLostAllAbilities } = deps
  for (const seat of seats) {
    for (const aura of seat.battlefieldCards ?? []) {
      if (aura.attachedToCardId !== card.id) continue
      if (hasLostAllAbilities?.(aura, seats, turnState)) continue
      if (cardHasRule(aura, 'cocoonUntapLock', seats, turnState) === true && getCounterAmount(aura, 'pupa') > 0) {
        return true
      }
      if (cardHasRule(aura, 'merseineUntapLock', seats, turnState) === true && getCounterAmount(aura, 'net') > 0) {
        return true
      }
    }
  }
  return false
}

// #40 Pulmonic Sliver: All Slivers have "If this permanent would be put into a graveyard, you may put it on top of its owner's library instead."
export function hasPulmonicSliverReplacement(seats, turnState, card, deps) {
  if (!Array.isArray(seats) || !card || card.isToken === true) return false
  const { cardHasRule, hasLostAllAbilities, deriveCharacteristics } = deps
  const chars = deriveCharacteristics?.(card, turnState?.continuousEffects ?? [], seats, turnState)
  if (!hasSubtype(cardTypeLine(card, chars), 'Sliver', chars) && !isChangeling(card)) return false
  if (hasLostAllAbilities?.(card, seats, turnState)) return false
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (hasLostAllAbilities?.(perm, seats, turnState)) continue
      if (cardHasRule(perm, 'pulmonicSliverLibraryTop', seats, turnState) === true) {
        return true
      }
    }
  }
  return false
}

// #71 Withering Wisps: Activate no more times each turn than the number of snow Swamps you control.
export function getWitheringWispsMaxActivations(seats, turnState, controllerSeatId, deps) {
  const seat = seats?.find((s) => s.id === controllerSeatId)
  if (!seat) return 0
  const { deriveCharacteristics } = deps
  let count = 0
  for (const perm of seat.battlefieldCards ?? []) {
    const chars = deriveCharacteristics?.(perm, turnState?.continuousEffects ?? [], seats, turnState)
    const tl = cardTypeLine(perm, chars)
    if (/\bSnow\b/i.test(tl) && hasSubtype(tl, 'Swamp', chars)) {
      count += 1
    }
  }
  return count
}

export function getWitheringWispsUsedCount(turnState, card) {
  const bucket = getTurnBucket(turnState, false)
  if (!bucket || !card?.id) return 0
  return bucket.witheringWispsActivations.get(`${card.id}\0${card.battlefieldExits ?? 0}`) ?? 0
}

export function incrementWitheringWispsUsedCount(turnState, card) {
  const bucket = getTurnBucket(turnState, true)
  if (!bucket || !card?.id) return
  const key = `${card.id}\0${card.battlefieldExits ?? 0}`
  bucket.witheringWispsActivations.set(key, (bucket.witheringWispsActivations.get(key) ?? 0) + 1)
}

// #90 Dazzling Beauty: Cast this spell only during the declare blockers step.
export function isCastOnlyDuringDeclareBlockersBlocked(turnState, definition) {
  if (definition?.castOnlyDuringDeclareBlockers !== true) return false
  return turnState?.step !== 'declareBlockers'
}

// #57 Eriette, the Beguiler: "for as long as that Aura is attached to it" control check.
export function isAuraStillAttached(seats, auraCardId, auraExits, targetCardId) {
  if (!Array.isArray(seats) || typeof auraCardId !== 'string' || typeof targetCardId !== 'string') return false
  for (const seat of seats) {
    const aura = (seat.battlefieldCards ?? []).find((p) => p.id === auraCardId)
    if (!aura) continue
    if (Number.isSafeInteger(auraExits) && (aura.battlefieldExits ?? 0) !== auraExits) return false
    return aura.attachedToCardId === targetCardId
  }
  return false
}

// ============================================================================
// 5. Dynamic Inherited / Granted Activated Abilities
//    #29 Conspicuous Snoop, #32 Experiment Kraj, #33 Hold for Ransom,
//    #38 Mistform Sliver, #41 Quicksmith Spy (whileYouControlSource),
//    #52 Archery Training, #56 Equinox
// ============================================================================

const P65A_INHERIT_DEPTH = new Set()

function cloneAbilities(abilities, extra = {}) {
  if (!Array.isArray(abilities) || abilities.length === 0) return []
  return abilities.map((ab, idx) => ({
    ...structuredClone(ab),
    ...(typeof extra === 'function' ? extra(ab, idx) : extra),
  }))
}

export function getP65aInheritedActivatedAbilities(card, seats, turnState, deps) {
  if (!card?.id || !Array.isArray(seats)) return []
  if (P65A_INHERIT_DEPTH.has(card.id)) return []
  P65A_INHERIT_DEPTH.add(card.id)
  try {
    const out = []
    const controller = seats.find((s) => (s.battlefieldCards ?? []).some((p) => p.id === card.id))
    if (!controller) return out
    const { cardHasRule, hasLostAllAbilities, deriveCharacteristics, getStoredActivated } = deps
    const selfLost = Boolean(hasLostAllAbilities?.(card, seats, turnState))
    const cardChars = deriveCharacteristics?.(card, turnState?.continuousEffects ?? [], seats, turnState)
    const tl = cardTypeLine(card, cardChars)

    const getOwn = (src) => {
      const list = [...(getStoredActivated?.(src) ?? []), ...(Array.isArray(src?.copiedActivatedAbilities) ? src.copiedActivatedAbilities : [])]
      return list.filter((ab) => ab && typeof ab === 'object' && (!ab.activationZone || ab.activationZone === 'battlefield'))
    }

    // 1. #41 Quicksmith Spy: temporary/linked granted activated abilities while controller controls granting source.
    if (Array.isArray(card.p65aWhileYouControlGrantedActivated)) {
      const exits = card.battlefieldExits ?? 0
      for (const entry of card.p65aWhileYouControlGrantedActivated) {
        if (!entry || (entry.targetExits !== undefined && entry.targetExits !== exits)) continue
        const grantSeat = seats.find((s) => s.id === entry.grantorSeatId)
        const grantor = grantSeat?.battlefieldCards?.find((p) => p.id === entry.grantorCardId)
        if (!grantor) continue
        if (entry.grantorExits !== undefined && (grantor.battlefieldExits ?? 0) !== entry.grantorExits) continue
        out.push(structuredClone(entry.ability))
      }
    }

    // 2. Aura-granted abilities (#33 Hold for Ransom, #52 Archery Training, #56 Equinox)
    for (const s of seats) {
      for (const aura of s.battlefieldCards ?? []) {
        if (aura.attachedToCardId !== card.id) continue
        if (hasLostAllAbilities?.(aura, seats, turnState)) continue

        if (cardHasRule(aura, 'holdForRansomGrantedAbility', seats, turnState) === true) {
          out.push({
            kind: 'ruleSequence',
            manaCost: { generic: 7 },
            tapCost: false,
            sacrificeSource: false,
            sorcerySpeed: true,
            grantingAuraCardId: aura.id,
            instructions: [{
              type: 'effectProgram',
              label: "Hold for Ransom's controller sacrifices it and draws a card.",
              program: [{ op: 'p65aHoldForRansomSacrifice', auraCardId: aura.id, auraExits: aura.battlefieldExits ?? 0 }],
            }],
          })
        }

        if (cardHasRule(aura, 'archeryTrainingGrantedAbility', seats, turnState) === true) {
          out.push({
            kind: 'ruleSequence',
            manaCost: { generic: 0 },
            tapCost: true,
            sacrificeSource: false,
            grantingAuraCardId: aura.id,
            targetKind: 'creature',
            instructions: [{
              type: 'effectProgram',
              label: 'This creature deals X damage to target attacking or blocking creature, where X is the number of arrow counters on Archery Training.',
              targets: [{ cardId: 'targetCard', requireCreature: true, requireAttackingOrBlocking: true }],
              targetCardId: 'targetCard',
              program: [{
                op: 'p65aArcheryTrainingDamage',
                auraCardId: aura.id,
                auraExits: aura.battlefieldExits ?? 0,
                target: { card: { slot: 'targetCardId' } },
              }],
            }],
          })
        }

        if (cardHasRule(aura, 'equinoxGrantedAbility', seats, turnState) === true) {
          out.push({
            kind: 'ruleSequence',
            manaCost: { generic: 0 },
            tapCost: true,
            sacrificeSource: false,
            grantingAuraCardId: aura.id,
            target: { kind: 'stackObject' },
            targetKind: 'stackObject',
            instructions: [{
              type: 'effectProgram',
              label: 'Counter target spell if it would destroy a land you control.',
              targets: [{ stackObjectId: 'targetStackObjectId', zone: 'stack', requireStackKinds: ['spell'] }],
              targetStackObjectId: 'targetStackObject',
              program: [{ op: 'p65aEquinoxCounter', stackObject: { slot: 'targetStackObjectId' } }],
            }],
          })
        }
      }
    }

    // 3. #38 Mistform Sliver: All Slivers have "{1}: This permanent becomes the creature type of your choice in addition to its other types until end of turn."
    if (hasSubtype(tl, 'Sliver', cardChars) || isChangeling(card)) {
      let mistformCount = 0
      for (const s of seats) {
        if (s.isEliminated) continue
        for (const perm of s.battlefieldCards ?? []) {
          if (hasLostAllAbilities?.(perm, seats, turnState)) continue
          if (cardHasRule(perm, 'mistformSliverGrant', seats, turnState) === true) {
            mistformCount += 1
          }
        }
      }
      for (let i = 0; i < mistformCount; i += 1) {
        out.push({
          kind: 'ruleSequence',
          manaCost: { generic: 1 },
          tapCost: false,
          sacrificeSource: false,
          instructions: [{
            type: 'effectProgram',
            label: 'This permanent becomes the creature type of your choice in addition to its other types until end of turn.',
            program: [{ op: 'p65aMistformChooseType' }],
          }],
        })
      }
    }

    if (selfLost) return out

    // 4. #29 Conspicuous Snoop: As long as top card of your library is a Goblin card, this creature has all activated abilities of that card.
    if (cardHasRule(card, 'conspicuousSnoopTopGoblinAbilities', seats, turnState) === true) {
      const top = controller.mainDeck?.at(-1)
      if (top && (hasSubtype(cardTypeLine(top), 'Goblin') || isChangeling(top))) {
        out.push(...cloneAbilities(getOwn(top), { inheritedFromCardId: top.id }))
      }
    }

    // 5. #32 Experiment Kraj: has all activated abilities of each other creature with a +1/+1 counter on it.
    if (cardHasRule(card, 'experimentKrajPlusOneCounterAbilities', seats, turnState) === true) {
      for (const s of seats) {
        if (s.isEliminated) continue
        for (const other of s.battlefieldCards ?? []) {
          if (other.id === card.id) continue
          if (getCounterAmount(other, '+1/+1') <= 0) continue
          const otherChars = deriveCharacteristics?.(other, turnState?.continuousEffects ?? [], seats, turnState)
          if (!isCreatureType(cardTypeLine(other, otherChars))) continue
          if (hasLostAllAbilities?.(other, seats, turnState)) continue
          out.push(...cloneAbilities(getOwn(other), { inheritedFromCardId: other.id }))
        }
      }
    }

    return out
  } finally {
    P65A_INHERIT_DEPTH.delete(card.id)
  }
}

// Helper for #65 Merseine: enchanted creature's mana cost for activated ability
export function getMerseineActivatedManaCost(seats, auraCard, getCardSpell) {
  if (!auraCard?.attachedToCardId || !Array.isArray(seats)) return null
  for (const s of seats) {
    const host = (s.battlefieldCards ?? []).find((p) => p.id === auraCard.attachedToCardId)
    if (host) {
      return extractManaCost(getCardSpell?.(host)) ?? { generic: 0 }
    }
  }
  return null
}

// Helper for #65 Merseine: enchanted creature's controller seat id
export function getEnchantedPermanentControllerSeatId(seats, auraCard) {
  if (!auraCard?.attachedToCardId || !Array.isArray(seats)) return null
  for (const s of seats) {
    if ((s.battlefieldCards ?? []).some((p) => p.id === auraCard.attachedToCardId)) return s.id
  }
  return null
}
