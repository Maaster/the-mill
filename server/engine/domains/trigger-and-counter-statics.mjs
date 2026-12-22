import { getP65aInheritedActivatedAbilities } from './inherited-abilities.mjs'
import {
  getAcolyteOfBahamutReduction,
  getDeathMaskDuplicantKeywords,
  getEnchantedPermanentControllerSeatId,
  getGrantedEncoreP65a,
  getGrantedFabricateBonus,
  getGrantedHarmonizeCost,
  getGrantedReplicateCostP65a,
  getInspiringLeaderBonus,
  getMerseineActivatedManaCost,
  getWitheringWispsMaxActivations,
  hasChromaticArmorDamagePrevention,
  hasCircuCastProhibition,
  hasNecrobloomDredge,
  hasPulmonicSliverReplacement,
  isAuraCounterUntapPrevented,
  isAuraStillAttached,
  isCastOnlyDuringDeclareBlockersBlocked,
  isZurgoCantSacrifice,
} from './static-ability-grants.mjs'

export {
  getAcolyteOfBahamutReduction,
  getDeathMaskDuplicantKeywords,
  getEnchantedPermanentControllerSeatId,
  getGrantedEncoreP65a,
  getGrantedFabricateBonus,
  getGrantedHarmonizeCost,
  getGrantedReplicateCostP65a,
  getInspiringLeaderBonus,
  getMerseineActivatedManaCost,
  getP65aInheritedActivatedAbilities,
  getWitheringWispsMaxActivations,
  hasChromaticArmorDamagePrevention,
  hasCircuCastProhibition,
  hasNecrobloomDredge,
  hasPulmonicSliverReplacement,
  isAuraCounterUntapPrevented,
  isAuraStillAttached,
  isCastOnlyDuringDeclareBlockersBlocked,
  isZurgoCantSacrifice,
}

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
