// Tokens, Planeswalkers, Counters, Sectors, Banding, Copy Exceptions,
// Off-Battlefield Creature CDA, Keyword Counter Timestamps & Static Grants.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` remains browser-bundle safe.

import { computeManaShortfall } from '../../../shared/auto-tap.ts'
import { getManaPayment, spendManaPayment } from '../../rules-mana/mana-payment.mjs'
import { hasPendingInteraction } from '../../rules-state/pending-interaction.mjs'

export const SPACE_SECTORS = Object.freeze(['alpha', 'beta', 'gamma'])

export const RAYAMI_KEYWORDS = Object.freeze([
  'Flying',
  'First strike',
  'Double strike',
  'Deathtouch',
  'Haste',
  'Hexproof',
  'Indestructible',
  'Lifelink',
  'Menace',
  'Protection',
  'Reach',
  'Trample',
  'Vigilance',
])

// ---------------------------------------------------------------------------
// 1. Grist, the Hunger Tide — Off-battlefield 1/1 Insect creature CDA (CR 604.3)
// ---------------------------------------------------------------------------
export function applyOffBattlefieldCreatureCda(card, derived, onBattlefield, cardHasRuleFn) {
  if (onBattlefield || !card || !derived || typeof cardHasRuleFn !== 'function') return
  if (cardHasRuleFn(card, 'offBattlefieldCreatureInsect11') !== true) return
  const rawTypeLine = String(derived.typeLine ?? card.type_line ?? '')
  const [typesPartRaw, subtypesPartRaw = ''] = rawTypeLine.split(/\s+[—-]\s+/, 2)
  const types = typesPartRaw.split(/\s+/).filter(Boolean)
  if (!types.some((t) => t.toLocaleLowerCase('en') === 'creature')) types.push('Creature')
  const subtypes = subtypesPartRaw.split(/\s+/).filter(Boolean)
  if (!subtypes.some((s) => s.toLocaleLowerCase('en') === 'insect')) subtypes.push('Insect')
  derived.typeLine = `${types.join(' ')} — ${subtypes.join(' ')}`
  derived.power = 1
  derived.toughness = 1
}

export function isOffBattlefieldInsectCreature(card, cardHasRuleFn) {
  return Boolean(card && typeof cardHasRuleFn === 'function' && cardHasRuleFn(card, 'offBattlefieldCreatureInsect11') === true)
}

// ---------------------------------------------------------------------------
// 2. Counter Doubling & Halving (Innkeeper's Talent L3, Vorinclex, Monstrous Raider)
// ---------------------------------------------------------------------------
export function applyCounterPutMultiplier(seats, turnState, putterSeatId, amount, cardHasRuleFn, isLostFn) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return amount
  if (!Array.isArray(seats) || !Number.isSafeInteger(putterSeatId) || typeof cardHasRuleFn !== 'function') return amount
  let doublers = 0
  let halvers = 0
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (seat.id === putterSeatId) {
        if (cardHasRuleFn(perm, 'doubleCountersPutByController', seats, turnState) === true
          && !isLostFn?.(perm, seats, turnState)) {
          doublers += 1
        }
      } else {
        if (cardHasRuleFn(perm, 'halveCountersPutByOpponents', seats, turnState) === true
          && !isLostFn?.(perm, seats, turnState)) {
          halvers += 1
        }
      }
    }
  }
  if (doublers === 0 && halvers === 0) return amount
  let result = amount
  // CR 616.1: Affected player/controller chooses order; doubling first then halving is
  // the standard controller-favorable order (and exact when only one side applies).
  for (let i = 0; i < Math.min(doublers, 10); i += 1) {
    result = Math.min(999, result * 2)
  }
  for (let i = 0; i < Math.min(halvers, 10); i += 1) {
    result = Math.floor(result / 2)
  }
  return result
}

// ---------------------------------------------------------------------------
// 3. Space Sculptor (CR 702.158 & 704.5u — Space Beleren)
// ---------------------------------------------------------------------------
export function hasActiveSpaceSculptor(seats, turnState, cardHasRuleFn, isLostFn) {
  if (!Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return false
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'spaceSculptor', seats, turnState) === true
        && !isLostFn?.(perm, seats, turnState)) {
        return true
      }
    }
  }
  return false
}

export function clearSectorsIfNoSpaceSculptor(seats, turnState, cardHasRuleFn, isLostFn) {
  if (!Array.isArray(seats)) return
  if (hasActiveSpaceSculptor(seats, turnState, cardHasRuleFn, isLostFn)) return
  for (const seat of seats) {
    for (const perm of seat.battlefieldCards ?? []) {
      if (perm.spaceSector !== undefined) delete perm.spaceSector
    }
  }
}

export function isSameSectorBlockingActive(turnState) {
  return Boolean(turnState && turnState.sameSectorBlockOnlyTurnNumber === turnState.turnNumber)
}

export function getSectorBlockingError(attackerCard, blockerCard, turnState) {
  if (!isSameSectorBlockingActive(turnState)) return null
  const attackerSector = attackerCard?.spaceSector
  const blockerSector = blockerCard?.spaceSector
  if (!attackerSector) return null
  if (attackerSector !== blockerSector) {
    return 'Creatures in each sector can be blocked this turn only by creatures in the same sector.'
  }
  return null
}

// ---------------------------------------------------------------------------
// 4. Bands with other (CR 702.22 — Legendary creatures & Wolves of the Hunt)
// ---------------------------------------------------------------------------
export function parseBandsWithOtherRestrictions(keywords) {
  if (!Array.isArray(keywords)) return []
  const restrictions = []
  for (const kw of keywords) {
    if (typeof kw !== 'string') continue
    const lower = kw.toLocaleLowerCase('en').trim()
    if (!lower.startsWith('bands with other ')) continue
    const rest = kw.trim().slice('bands with other '.length).trim()
    const namedMatch = /^creatures named (.+)$/i.exec(rest)
    if (namedMatch) {
      restrictions.push({ kind: 'named', name: namedMatch[1].trim(), label: kw.trim() })
    } else if (/^legendary creatures$/i.test(rest)) {
      restrictions.push({ kind: 'legendary', label: kw.trim() })
    } else {
      restrictions.push({ kind: 'subtype', subtype: rest.replace(/\s+creatures$/i, '').trim(), label: kw.trim() })
    }
  }
  return restrictions
}

export function cardMatchesBandsWithOther(card, derived, restriction) {
  if (!card || !restriction) return false
  if (restriction.kind === 'legendary') {
    return /\bLegendary\b/i.test(derived?.typeLine ?? card.type_line ?? '')
  }
  if (restriction.kind === 'named') {
    const name = derived?.name ?? card.name ?? ''
    return name.toLocaleLowerCase('en') === restriction.name.toLocaleLowerCase('en')
  }
  if (restriction.kind === 'subtype') {
    const typeLine = derived?.typeLine ?? card.type_line ?? ''
    const escaped = restriction.subtype.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`\\b${escaped}\\b`, 'i').test(typeLine)
  }
  return false
}

// ---------------------------------------------------------------------------
// 5. Nyxbloom Ancient — Tap permanent for mana multiplier (CR 106.12b)
// ---------------------------------------------------------------------------
export function getTapPermanentManaMultiplier(seats, turnState, seatId, cardHasRuleFn, isLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId) || typeof cardHasRuleFn !== 'function') return 1
  const seat = seats.find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return 1
  let factor = 1
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'tapPermanentManaTriple', seats, turnState) === true
      && !isLostFn?.(perm, seats, turnState)) {
      factor = Math.min(81, factor * 3)
    }
    if (cardHasRuleFn(perm, 'tapPermanentManaDouble', seats, turnState) === true
      && !isLostFn?.(perm, seats, turnState)) {
      factor = Math.min(81, factor * 2)
    }
  }
  return factor
}

// ---------------------------------------------------------------------------
// 6. Rayami, First of the Fallen — Keywords from exiled creature cards w/ blood counter
// ---------------------------------------------------------------------------
export function getRayamiMirroredKeywords(seats) {
  if (!Array.isArray(seats)) return []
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
    for (const card of seat.exileCards ?? []) {
      const blood = Number(card?.bloodCounters ?? card?.counters?.blood ?? card?.otherCounters?.blood ?? 0)
      if (!Number.isFinite(blood) || blood <= 0) continue
      const typeLine = String(card.type_line ?? '').split('//', 1)[0]
      if (!/\bCreature\b/i.test(typeLine)) continue
      const cardKeywords = Array.isArray(card.keywords) ? card.keywords : []
      for (const kw of cardKeywords) {
        if (typeof kw !== 'string') continue
        const lower = kw.toLocaleLowerCase('en')
        if (lower.startsWith('protection from ')) {
          addKw(kw)
          continue
        }
        for (const allowed of RAYAMI_KEYWORDS) {
          if (lower === allowed.toLocaleLowerCase('en')) {
            addKw(allowed)
            break
          }
        }
      }
      // Also parse protection from oracle_text if printed there (e.g. "Protection from black")
      const oracle = String(card.oracle_text ?? '')
      for (const match of oracle.matchAll(/\bProtection from ([^\n.,;()]+)/gi)) {
        addKw(`Protection from ${match[1].trim()}`)
      }
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// 7. Takeno, Samurai General — Total bushido points on a creature
// ---------------------------------------------------------------------------
export function getBushidoTotal(card, derived) {
  if (!card) return 0
  let total = 0
  const printed = derived?.abilitiesRemoved === true ? 0 : Number(card.keywordValues?.Bushido ?? 0)
  if (Number.isFinite(printed) && printed > 0) total += printed
  const grantedVal = Number(derived?.grantedKeywordValues?.Bushido ?? derived?.grantedKeywordValues?.bushido ?? 0)
  if (Number.isFinite(grantedVal) && grantedVal > 0) total += grantedVal
  const bonus = Number(derived?.extraBushido ?? 0)
  if (Number.isFinite(bonus) && bonus > 0) total += bonus
  if (total === 0 && Array.isArray(derived?.keywords)) {
    for (const kw of derived.keywords) {
      if (typeof kw !== 'string') continue
      const m = /^bushido\s+(\d+)$/i.exec(kw.trim())
      if (m) total += Number(m[1])
    }
  }
  return total
}

// ---------------------------------------------------------------------------
// 8. Bludgeon Brawl — Noncreature, non-Equipment artifacts become Equipment
// ---------------------------------------------------------------------------
export function hasBludgeonBrawlActive(seats, turnState, cardHasRuleFn, isLostFn) {
  if (!Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return false
  for (const seat of seats) {
    if (seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (cardHasRuleFn(perm, 'bludgeonBrawlEquipment', seats, turnState) === true
        && !isLostFn?.(perm, seats, turnState)) {
        return true
      }
    }
  }
  return false
}

export function isBludgeonBrawlAffectedArtifact(card, derived) {
  if (!card || !derived) return false
  const tl = String(derived.typeLine ?? card.type_line ?? '')
  return /\bArtifact\b/i.test(tl) && !/\bCreature\b/i.test(tl) && !/\bEquipment\b/i.test(tl)
}

// ---------------------------------------------------------------------------
// 9. Thick-Skinned Goblin (Echo {0}) & Jabari's Influence (After combat)
// ---------------------------------------------------------------------------
export function hasEchoZeroAlternative(seats, turnState, seatId, cardHasRuleFn, isLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId) || typeof cardHasRuleFn !== 'function') return false
  const seat = seats.find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    cardHasRuleFn(perm, 'echoZeroAlternative', seats, turnState) === true
    && !isLostFn?.(perm, seats, turnState))
}

export function isAfterCombatStep(turnState) {
  if (!turnState) return false
  return turnState.step === 'postcombatMain'
    || turnState.step === 'endStep'
    || turnState.step === 'end'
    || turnState.step === 'cleanup'
    || turnState.combatOccurredThisTurn === true
}

// ---------------------------------------------------------------------------
// 10. Twins of Discord — Odd/even mana value can't block this turn
// ---------------------------------------------------------------------------
export function isBlockedByCantBlockParity(blockerCard, turnState) {
  if (!blockerCard || !turnState) return false
  if (turnState.cantBlockParityTurnNumber !== turnState.turnNumber) return false
  const parities = Array.isArray(turnState.cantBlockParitiesThisTurn)
    ? turnState.cantBlockParitiesThisTurn
    : (typeof turnState.cantBlockParityThisTurn === 'string' ? [turnState.cantBlockParityThisTurn] : [])
  if (parities.length === 0) return false
  const mv = Number.isSafeInteger(blockerCard.cmc) ? Math.max(0, blockerCard.cmc) : 0
  const isOdd = mv % 2 === 1
  if (isOdd && parities.includes('odd')) return true
  if (!isOdd && parities.includes('even')) return true
  return false
}

// ---------------------------------------------------------------------------
// 11. Quenchable Fire — Opponent pays {U} before next upkeep step (CR 116.2c)
// ---------------------------------------------------------------------------
export function payQuenchableFireUpkeep(seats, turnState, actorSeatId, entryId = null) {
  if (!turnState || turnState.rulesEnabled === false || turnState.gameOver) {
    return { ok: false, error: 'Special actions cannot be taken right now.' }
  }
  if (turnState.prioritySeatId !== actorSeatId) {
    return { ok: false, error: 'Only the player with priority may take this special action.' }
  }
  if (hasPendingInteraction(turnState, seats)) {
    return { ok: false, error: 'Resolve the pending interaction before taking this special action.' }
  }
  const seat = Array.isArray(seats) ? seats.find((s) => s.id === actorSeatId && !s.isEliminated) : null
  if (!seat) return { ok: false, error: 'Player not found.' }
  const pending = Array.isArray(turnState?.pendingPayBeforeStepEffects) ? turnState.pendingPayBeforeStepEffects : []
  const entry = pending.find((item) => item && item.paid !== true
    && item.payerSeatId === actorSeatId
    && (entryId === null || item.id === entryId))
  if (!entry) return { ok: false, error: 'No unpaid Quenchable Fire payment is pending for this player.' }
  const neededManaCost = { blue: 1 }
  const payment = getManaPayment(seat, neededManaCost, undefined, false, false, seats)
  if (!payment) {
    return {
      ok: false,
      error: 'Not enough blue mana ({U}) to pay for Quenchable Fire.',
      neededManaCost,
      manaShortfall: computeManaShortfall(seat.manaCounters, neededManaCost),
    }
  }
  spendManaPayment(seat, payment)
  entry.paid = true
  turnState.passedPrioritySeatIds = []
  return { ok: true, entry }
}
