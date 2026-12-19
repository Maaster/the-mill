import { getCounterAmount, getPermanentCounterTypes } from '../../rules-state/rules-counters.mjs'

// Player Counters, Votes, Secret Choices, Shields/Prevention, Dice & Additive Remainder.
// Pure browser-bundle-safe leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs`
// can import helpers directly.


const processedP64fEntryEvents = new WeakSet()

// ---------------------------------------------------------------------------
// 1. Entry replacements: Containment Priest (#3), Mistcaller (#12), Don't Blink (#6)
// ---------------------------------------------------------------------------

export function applyP64fEntryReplacements(seats, turnState, events, helpers) {
  if (!Array.isArray(events) || events.length === 0) return
  const {
    findBattlefieldCard,
    deriveCardCharacteristics,
    isCreature,
    cardHasRule,
    shuffleCards,
  } = helpers

  const entryEvents = events.filter((event) =>
    event?.type === 'permanent-entered'
    && typeof event.cardId === 'string'
    && event.replacedByExile !== true
    && !processedP64fEntryEvents.has(event))
  if (entryEvents.length === 0) return

  const enteringIds = new Set(entryEvents.map((event) => event.cardId))

  const hasContainmentPriest = seats.some((seat) =>
    (seat.battlefieldCards ?? []).some((source) =>
      !enteringIds.has(source.id)
      && cardHasRule(source, 'exileNonCastNontokenCreatures', seats, turnState) === true))

  const mistcallerActive = Boolean(turnState && (turnState.playerEffects ?? []).some((e) =>
    e.kind === 'exileNonCastNontokenCreatures' && e.createdTurnNumber === turnState.turnNumber))

  const dontBlinkActive = Boolean(turnState && (turnState.playerEffects ?? []).some((e) =>
    e.kind === 'shuffleExileEnteringCreatures' && e.createdTurnNumber === turnState.turnNumber))

  if (!hasContainmentPriest && !mistcallerActive && !dontBlinkActive) return

  const ownersToShuffle = new Set()

  for (const event of entryEvents) {
    processedP64fEntryEvents.add(event)
    const found = findBattlefieldCard(seats, event.cardId)
    if (!found) continue
    const { card, seat } = found
    const chars = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
    if (!isCreature(card, chars)) continue

    // Don't Blink: "Until end of turn, if one or more creatures would enter from exile or
    // after being cast from exile, their owners shuffle them into their libraries instead."
    const fromExile = event.enteredFromZone === 'exile'
      || (event.wasCast === true && (event.castOriginZone === 'exile' || event.castFromZone === 'exile'))
    if (dontBlinkActive && fromExile) {
      const idx = (seat.battlefieldCards ?? []).findIndex((c) => c.id === card.id)
      if (idx !== -1) seat.battlefieldCards.splice(idx, 1)
      seat.battlefieldCount = (seat.battlefieldCards ?? []).length
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      const owner = seats.find((s) => s.id === ownerSeatId) ?? seat
      if (card.isToken !== true) {
        owner.mainDeck ??= []
        const returned = { ...card }
        delete returned.rotation
        delete returned.x
        delete returned.y
        delete returned.summoningSick
        delete returned.damageMarked
        delete returned.deathtouchDamageMarked
        delete returned.exiledFaceDown
        owner.mainDeck.push(returned)
        owner.deckCount = owner.mainDeck.length
        ownersToShuffle.add(owner)
      }
      event.replacedByExile = true
      events.push({
        type: 'card-shuffled-into-library',
        cardId: card.id,
        seatId: owner.id,
        cardName: card.name,
        fromZone: 'entryReplacement',
      })
      continue
    }

    // Containment Priest & Mistcaller: "If a nontoken creature would enter and it wasn't cast, exile it instead."
    if ((hasContainmentPriest || mistcallerActive) && event.wasCast !== true && card.isToken !== true) {
      const idx = (seat.battlefieldCards ?? []).findIndex((c) => c.id === card.id)
      if (idx !== -1) seat.battlefieldCards.splice(idx, 1)
      seat.battlefieldCount = (seat.battlefieldCards ?? []).length
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      const owner = seats.find((s) => s.id === ownerSeatId) ?? seat
      owner.exileCards ??= []
      const exiled = { ...card }
      delete exiled.rotation
      delete exiled.x
      delete exiled.y
      delete exiled.summoningSick
      delete exiled.damageMarked
      delete exiled.deathtouchDamageMarked
      exiled.exiledFaceDown = false
      owner.exileCards.push(exiled)
      event.replacedByExile = true
      events.push({
        type: 'card-exiled',
        cardId: card.id,
        seatId: owner.id,
        cardName: card.name,
        fromZone: 'entryReplacement',
      })
    }
  }

  for (const owner of ownersToShuffle) {
    if (Array.isArray(owner.mainDeck) && owner.mainDeck.length > 1) {
      if (typeof shuffleCards === 'function') {
        shuffleCards(owner.mainDeck)
      }
    }
    events.push({ type: 'library-shuffled', seatId: owner.id })
  }
}

// ---------------------------------------------------------------------------
// 2. Sigarda, Host of Herons (#30): opponents can't cause you to sacrifice permanents
// ---------------------------------------------------------------------------

export function opponentsProhibitSacrificeOnly(seats, turnState, affectedSeatId, sourceControllerSeatId, cardHasRuleFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(affectedSeatId) || !Number.isSafeInteger(sourceControllerSeatId)) return false
  if (affectedSeatId === sourceControllerSeatId) return false
  if (typeof cardHasRuleFn !== 'function') return false
  const affectedSeat = seats.find((s) => s.id === affectedSeatId && !s.isEliminated)
  if (!affectedSeat) return false
  return (affectedSeat.battlefieldCards ?? []).some((permanent) =>
    cardHasRuleFn(permanent, 'opponentsCantCauseSacrifice', seats, turnState) === true)
}

// ---------------------------------------------------------------------------
// 3. Cornered Market (#31): can't cast spells / play nonbasic lands sharing name with a nontoken permanent
// ---------------------------------------------------------------------------

export function isCorneredMarketProhibited(seats, turnState, card, isLandPlay, cardHasRuleFn) {
  if (!Array.isArray(seats) || !card || typeof card.name !== 'string' || !card.name) return false
  if (typeof cardHasRuleFn !== 'function') return false
  const hasMarket = seats.some((owner) =>
    (owner.battlefieldCards ?? []).some((perm) =>
      cardHasRuleFn(perm, 'corneredMarketLock', seats, turnState) === true))
  if (!hasMarket) return false
  if (isLandPlay) {
    const tl = String(card.type_line ?? '')
    if (!/\bLand\b/i.test(tl) || /\bBasic\b/i.test(tl)) return false
  }
  const targetName = card.name.toLocaleLowerCase('en')
  return seats.some((owner) =>
    (owner.battlefieldCards ?? []).some((perm) =>
      perm.isToken !== true
      && typeof perm.name === 'string'
      && perm.name.toLocaleLowerCase('en') === targetName))
}

// ---------------------------------------------------------------------------
// 4. Shapeshifter (#38): CDA power = chosenNumber, toughness = 7 - chosenNumber
//    O(1) fast-path guard (`card.power === '*' && card.toughness === '7-*'`).
// ---------------------------------------------------------------------------

export function applyShapeshifterCda(card, derived, cardHasRuleLookup) {
  if (!card || card.power !== '*' || card.toughness !== '7-*') return
  if (typeof cardHasRuleLookup === 'function' && cardHasRuleLookup(card, 'shapeshifterPt') !== true) return
  const chosen = Number.isSafeInteger(card.chosenNumber) ? Math.max(0, Math.min(7, card.chosenNumber)) : 0
  derived.power = chosen
  derived.toughness = 7 - chosen
}

// ---------------------------------------------------------------------------
// 5. Secret choice viewer redaction (#22-#25, #79)
// ---------------------------------------------------------------------------

export function redactSecretChoiceForViewer(card, viewerSeatId) {
  if (!card || !card.secretChoice || card.secretChoice.revealed === true) return card
  if (Number.isSafeInteger(viewerSeatId) && card.secretChoice.ownerSeatId === viewerSeatId) return card
  const copy = { ...card }
  copy.secretChoice = { kind: card.secretChoice.kind, revealed: false }
  return copy
}

// ---------------------------------------------------------------------------
// 6. Modified permanent check (CR 700.9 — #76 Lethal Throwdown LKI)
// ---------------------------------------------------------------------------

export function isModifiedPermanentForSeat(seats, card, controllerSeatId) {
  if (!card) return false
  if (getPermanentCounterTypes(card).some((t) => getCounterAmount(card, t) > 0)) return true
  for (const s of seats ?? []) {
    for (const perm of s.battlefieldCards ?? []) {
      if (perm.attachedToCardId !== card.id) continue
      const tl = String(perm.type_line ?? '')
      if (/\bEquipment\b/i.test(tl)) return true
      if (/\bAura\b/i.test(tl) && s.id === controllerSeatId) return true
    }
  }
  return false
}

// ---------------------------------------------------------------------------
// 7. Aminatou's Augury (#32): one free spell per nonland card type
// ---------------------------------------------------------------------------

const NONLAND_CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Planeswalker', 'Sorcery']
const AUGURY_USED_SYM = Symbol.for('p64f.auguryUsedTypes')

export function cardNonlandTypes(card) {
  const head = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return NONLAND_CARD_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(head))
}

export function auguryUnusedCardTypes(turnState, card, groupId) {
  if (!groupId || !card) return []
  const store = turnState?.[AUGURY_USED_SYM]
  const used = store && store.turnNumber === turnState?.turnNumber ? (store.byGroup[groupId] ?? []) : []
  return cardNonlandTypes(card).filter((t) => !used.includes(t))
}

export function markAuguryCardTypeUsed(turnState, groupId, chosenType) {
  if (!turnState || !groupId || !chosenType) return
  if (!turnState[AUGURY_USED_SYM] || turnState[AUGURY_USED_SYM].turnNumber !== turnState.turnNumber) {
    turnState[AUGURY_USED_SYM] = { turnNumber: turnState.turnNumber, byGroup: {} }
  }
  const prev = turnState[AUGURY_USED_SYM].byGroup[groupId] ?? []
  if (!prev.includes(chosenType)) {
    turnState[AUGURY_USED_SYM].byGroup[groupId] = [...prev, chosenType]
  }
}

// ---------------------------------------------------------------------------
// 8. Blocked-by-this-turn pairs (#8 Glyph of Delusion) — enumerable Symbol
// ---------------------------------------------------------------------------

const BLOCKED_PAIRS_SYM = Symbol.for('p64f.blockedPairsThisTurn')

export function recordBlockedPairThisTurn(turnState, blockerId, attackerId) {
  if (!turnState || typeof blockerId !== 'string' || typeof attackerId !== 'string') return
  const cur = turnState[BLOCKED_PAIRS_SYM]
  if (!cur || cur.turnNumber !== turnState.turnNumber) {
    turnState[BLOCKED_PAIRS_SYM] = { turnNumber: turnState.turnNumber, pairs: [[blockerId, attackerId]] }
    return
  }
  if (!cur.pairs.some(([b, a]) => b === blockerId && a === attackerId)) {
    cur.pairs = [...cur.pairs, [blockerId, attackerId]]
  }
}

export function wasBlockedByThisTurn(turnState, attackerId, blockerId) {
  const cur = turnState?.[BLOCKED_PAIRS_SYM]
  if (!cur || cur.turnNumber !== turnState?.turnNumber) return false
  return cur.pairs.some(([b, a]) => b === blockerId && a === attackerId)
}

// ---------------------------------------------------------------------------
// 9. Distinct damage sources controlled by seat this turn (#40 Case of the Burning Masks)
// ---------------------------------------------------------------------------

export function countDamageSourcesDealtDamageThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return 0
  const bySeat = turnState.damageSourceCardIdsBySeatThisTurn?.[seatId]
  if (Array.isArray(bySeat) && bySeat.length > 0) return new Set(bySeat).size
  const dmgEvents = turnState[Symbol.for('b10.damageEventsThisTurn')]
  if (dmgEvents && dmgEvents.turnNumber === turnState.turnNumber && Array.isArray(dmgEvents.events)) {
    return new Set(
      dmgEvents.events
        .filter((e) => e.sourceControllerSeatId === seatId && typeof e.sourceCardId === 'string')
        .map((e) => e.sourceCardId),
    ).size
  }
  return 0
}

// Pure helper module for Choose/Name, Random Choices, Player Rules & Lasting Effects.
// Pure leaf module (NO `node:*` imports) so `server/rules-characteristics.mjs` stays 100% browser-bundle safe.
// All battlefield scans called from deriveCardCharacteristics use O(1) fast-path guards first.

const ALL_COLORS = Object.freeze(['W', 'U', 'B', 'R', 'G'])
const COLOR_LETTER_TO_WORD = Object.freeze({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })
const COLOR_WORD_TO_LETTER = Object.freeze({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })
export const BASIC_LAND_SUBTYPES = Object.freeze(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])
export const NONBASIC_LAND_SUBTYPES = Object.freeze([
  'Cave', 'Cloud', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Planet',
  'Power-Plant', 'Sphere', 'Tower', 'Town', "Urza's",
])
export const ALL_LAND_SUBTYPES = Object.freeze([...BASIC_LAND_SUBTYPES, ...NONBASIC_LAND_SUBTYPES])
export const ALL_CARD_TYPES = Object.freeze([
  'Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery',
])

// Snapshot-safe trackers stored under enumerable Symbol.for keys on turnState so
// `{ ...turnState }` step transitions preserve them while JSON snapshots omit them (RV42).
const GY_THIS_COMBAT_SYM = Symbol.for('mtg.p65d.gyThisCombat')
const SEN_TRIPLETS_SYM = Symbol.for('mtg.p65d.senTriplets')
const ZEVLOR_NEXT_SPELL_SYM = Symbol.for('mtg.p65d.zevlorNextSpell')
const SHADOWBANE_SHIELDS_SYM = Symbol.for('mtg.p65d.shadowbaneShields')
const FALLEN_DAMAGED_SYM = Symbol.for('mtg.p65d.fallenDamaged')

// ---------------------------------------------------------------------------
// 1. Same-name permanents check (Chrome Replicator #6, Mechanized Production #19)
// ---------------------------------------------------------------------------

/**
 * Check if `controllerSeatId` controls at least `minCount` permanents matching
 * the filter that all share the same non-empty name (CR 708.2a: face-down permanents
 * have no name and cannot share a name with anything).
 */
export function hasSameNamePermanents(seats, turnState, controllerSeatId, { nonland = false, nontoken = false, artifactOnly = false } = {}, minCount = 2, deriveFn = null) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(controllerSeatId) || minCount <= 0) return false
  const seat = seats.find((s) => s && s.id === controllerSeatId && !s.isEliminated)
  if (!seat) return false
  const counts = new Map()
  for (const perm of seat.battlefieldCards ?? []) {
    if (!perm || perm.faceDown === true) continue
    if (nontoken && perm.isToken === true) continue
    const ch = typeof deriveFn === 'function'
      ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState)
      : null
    const name = String(ch?.name ?? perm.name ?? '').trim()
    if (!name) continue
    const typeLine = String(ch?.typeLine ?? perm.type_line ?? '')
    const front = typeLine.split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
    if (nonland && /\bLand\b/i.test(front)) continue
    if (artifactOnly && !/\bArtifact\b/i.test(front)) continue
    const next = (counts.get(name) ?? 0) + 1
    if (next >= minCount) return true
    counts.set(name, next)
  }
  return false
}

// ---------------------------------------------------------------------------
// 2. Common Cause (#7): Nonartifact creatures get +2/+2 as long as they all share a color
// ---------------------------------------------------------------------------

function extractColors(card, ch) {
  const raw = Array.isArray(ch?.colors) ? ch.colors : Array.isArray(card?.colors) ? card.colors : []
  const out = new Set()
  for (const c of raw) {
    const u = String(c ?? '').trim().toUpperCase()
    if (ALL_COLORS.includes(u)) out.add(u)
  }
  return out
}

export function getCommonCauseBonusCount(card, seats, turnState, cardHasRuleFn, hasLostFn, deriveBasicFn) {
  if (!card || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return 0
  // O(1) fast-path: count active Common Cause permanents on the battlefield.
  let activeCount = 0
  for (const seat of seats) {
    if (!seat || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (!/\bEnchantment\b/i.test(perm.type_line ?? '')) continue
      if (cardHasRuleFn(perm, 'commonCauseStatic', seats, turnState) === true
        && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))) {
        activeCount += 1
      }
    }
  }
  if (activeCount === 0) return 0

  // Check if all nonartifact creatures on the battlefield share at least one color.
  let shared = null
  let anyNonartifactCreature = false
  for (const seat of seats) {
    if (!seat || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      const ch = typeof deriveBasicFn === 'function' ? deriveBasicFn(perm) : null
      const typeLine = String(ch?.typeLine ?? perm.type_line ?? '')
      const front = typeLine.split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
      if (!/\bCreature\b/i.test(front) || /\bArtifact\b/i.test(front)) continue
      anyNonartifactCreature = true
      const cols = extractColors(perm, ch)
      if (cols.size === 0) return 0
      if (shared === null) {
        shared = new Set(cols)
      } else {
        for (const c of [...shared]) {
          if (!cols.has(c)) shared.delete(c)
        }
        if (shared.size === 0) return 0
      }
    }
  }
  if (!anyNonartifactCreature || !shared || shared.size === 0) return 0
  return activeCount
}

// ---------------------------------------------------------------------------
// 3. Graxiplon (#15): defending player controls 3+ creatures sharing a creature type
// ---------------------------------------------------------------------------

export function defenderControlsThreeSharingCreatureType(seats, turnState, defenderSeatId, deriveFn, getCreatureTypesFn, hasEveryCreatureTypeFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(defenderSeatId)) return false
  const seat = seats.find((s) => s && s.id === defenderSeatId && !s.isEliminated)
  if (!seat) return false
  let changelings = 0
  const typeCounts = new Map()
  for (const perm of seat.battlefieldCards ?? []) {
    const ch = typeof deriveFn === 'function' ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState) : null
    const typeLine = String(ch?.typeLine ?? perm.type_line ?? '')
    const front = typeLine.split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
    if (!/\bCreature\b/i.test(front)) continue
    if (typeof hasEveryCreatureTypeFn === 'function' && hasEveryCreatureTypeFn(perm, ch)) {
      changelings += 1
      if (changelings >= 3) return true
      continue
    }
    const types = typeof getCreatureTypesFn === 'function' ? getCreatureTypesFn(perm, ch) : []
    const seen = new Set()
    for (const t of types) {
      const k = String(t).trim().toLowerCase()
      if (!k || seen.has(k)) continue
      seen.add(k)
      typeCounts.set(k, (typeCounts.get(k) ?? 0) + 1)
    }
  }
  if (changelings >= 3) return true
  for (const cnt of typeCounts.values()) {
    if (cnt + changelings >= 3) return true
  }
  return false
}

// ---------------------------------------------------------------------------
// 4. Centaur of Attention (#51): greatest frequency among stored d6 results
// ---------------------------------------------------------------------------

export function getCentaurStoredDiceBonus(card, seats, turnState, cardHasRuleFn, hasLostFn) {
  // O(1) fast-path guard
  if (!card || !Array.isArray(card.storedDieResults) || card.storedDieResults.length === 0) return 0
  if (typeof cardHasRuleFn === 'function' && cardHasRuleFn(card, 'centaurOfAttentionStatic', seats, turnState) !== true) return 0
  if (typeof hasLostFn === 'function' && hasLostFn(card, seats, turnState)) return 0
  const freq = new Map()
  let best = 0
  for (const val of card.storedDieResults) {
    if (!Number.isSafeInteger(val)) continue
    const next = (freq.get(val) ?? 0) + 1
    if (next > best) best = next
    freq.set(val, next)
  }
  return best
}

// ---------------------------------------------------------------------------
// 5. Deification (#52): chosen planeswalker type hexproof + survive damage at 1 loyalty
// ---------------------------------------------------------------------------

function typeLineHasSubtype(typeLine, subtype) {
  if (!typeLine || !subtype) return false
  const parts = String(typeLine).split('//', 1)[0].split(/\s+[—-]\s+/)
  if (parts.length < 2) return false
  const subPart = parts.slice(1).join(' ')
  const escaped = String(subtype).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`\\b${escaped}\\b`, 'i').test(subPart)
}

export function hasDeificationHexproof(card, ownerSeat, seats, turnState, cardHasRuleFn, hasLostFn, typeLineOverride) {
  if (!card || !ownerSeat) return false
  const typeLine = String(typeLineOverride ?? card.type_line ?? '')
  // O(1) guard: only Planeswalkers can get Deification hexproof
  if (!/\bPlaneswalker\b/i.test(typeLine.split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0])) return false
  if (typeof cardHasRuleFn !== 'function') return false
  for (const perm of ownerSeat.battlefieldCards ?? []) {
    if (typeof perm?.chosenPlaneswalkerType !== 'string' || !perm.chosenPlaneswalkerType) continue
    if (cardHasRuleFn(perm, 'deificationPlaneswalkerStatic', seats, turnState) !== true) continue
    if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
    if (typeLineHasSubtype(typeLine, perm.chosenPlaneswalkerType)) return true
  }
  return false
}

export function shouldDeificationKeepOneLoyalty(targetCard, targetSeat, seats, turnState, cardHasRuleFn, hasLostFn, deriveFn, targetTypeLine) {
  if (!targetCard || !targetSeat || typeof cardHasRuleFn !== 'function') return false
  const typeLine = String(targetTypeLine ?? targetCard.type_line ?? '')
  if (!/\bPlaneswalker\b/i.test(typeLine.split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0])) return false
  let matchesDeification = false
  for (const perm of targetSeat.battlefieldCards ?? []) {
    if (typeof perm?.chosenPlaneswalkerType !== 'string' || !perm.chosenPlaneswalkerType) continue
    if (cardHasRuleFn(perm, 'deificationPlaneswalkerStatic', seats, turnState) !== true) continue
    if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
    if (typeLineHasSubtype(typeLine, perm.chosenPlaneswalkerType)) {
      matchesDeification = true
      break
    }
  }
  if (!matchesDeification) return false
  // "As long as you control a creature"
  return (targetSeat.battlefieldCards ?? []).some((p) => {
    const ch = typeof deriveFn === 'function' ? deriveFn(p, turnState?.continuousEffects ?? [], seats, turnState) : null
    const tl = String(ch?.typeLine ?? p.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
    return /\bCreature\b/i.test(tl)
  })
}

// ---------------------------------------------------------------------------
// 6. Shimmer (#57): each land of chosen land type has phasing
// ---------------------------------------------------------------------------

export function hasShimmerPhasing(card, seats, turnState, cardHasRuleFn, hasLostFn, typeLineOverride) {
  if (!card || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return false
  const typeLine = String(typeLineOverride ?? card.type_line ?? '')
  if (!/\bLand\b/i.test(typeLine.split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0])) return false
  for (const seat of seats) {
    if (!seat || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      const chosen = perm?.chosenOption
      if (typeof chosen !== 'string' || !chosen) continue
      if (cardHasRuleFn(perm, 'shimmerChosenLandTypePhasing', seats, turnState) !== true) continue
      if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
      if (typeLineHasSubtype(typeLine, chosen)) return true
    }
  }
  return false
}

// ---------------------------------------------------------------------------
// 7. Swirl the Mists (#58): all color words in text of spells and permanents -> chosen color word
// ---------------------------------------------------------------------------

export function getSwirlTheMistsColorChanges(seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return []
  const sources = []
  for (const seat of seats) {
    if (!seat || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      const rawColor = perm?.chosenManaColor ?? perm?.chosenOption
      if (typeof rawColor !== 'string' || !rawColor) continue
      if (cardHasRuleFn(perm, 'swirlTheMistsColorWord', seats, turnState) !== true) continue
      if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
      const word = COLOR_LETTER_TO_WORD[rawColor.toUpperCase()] ?? (COLOR_WORD_TO_LETTER[rawColor.toLowerCase()] ? rawColor.toLowerCase() : null)
      if (!word) continue
      sources.push({ word, ts: Number.isSafeInteger(perm.enteredTimestamp) ? perm.enteredTimestamp : 0 })
    }
  }
  if (sources.length === 0) return []
  sources.sort((a, b) => a.ts - b.ts)
  const changes = []
  for (const src of sources) {
    for (const fromWord of ['white', 'blue', 'black', 'red', 'green']) {
      if (fromWord !== src.word) {
        changes.push({ kind: 'color', from: fromWord, to: src.word })
      }
    }
  }
  return changes
}

// ---------------------------------------------------------------------------
// 8. Null Chamber (#22) & Sanctum Prelate (#26) cast/play restrictions
// ---------------------------------------------------------------------------

export function getNullChamberBlockError(cardName, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (typeof cardName !== 'string' || !cardName.trim() || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return null
  const needle = cardName.trim().toLowerCase()
  for (const seat of seats) {
    if (!seat || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      const names = perm?.nullChamberChosenNames
      if (!Array.isArray(names) || names.length === 0) continue
      if (cardHasRuleFn(perm, 'nullChamberBlockChosenNames', seats, turnState) !== true) continue
      if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
      if (names.some((n) => typeof n === 'string' && n.trim().toLowerCase() === needle)) {
        return `${perm.name} prevents spells named ${cardName} from being cast and lands named ${cardName} from being played.`
      }
    }
  }
  return null
}

export function getSanctumPrelateBlockError(typeLine, manaValue, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(manaValue) || typeof cardHasRuleFn !== 'function') return null
  const front = String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  if (/\bCreature\b/i.test(front)) return null
  for (const seat of seats) {
    if (!seat || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (!Number.isSafeInteger(perm?.chosenNumber)) continue
      if (cardHasRuleFn(perm, 'sanctumPrelateLock', seats, turnState) !== true) continue
      if (typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)) continue
      if (perm.chosenNumber === manaValue) {
        return `${perm.name} prevents noncreature spells with mana value ${manaValue} from being cast.`
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// 9. Absolute Virtue (#67): You have protection from each of your opponents
// ---------------------------------------------------------------------------

export function playerHasProtectionFromOpponents(seatId, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!Number.isSafeInteger(seatId) || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return false
  const seat = seats.find((s) => s && s.id === seatId && !s.isEliminated)
  if (!seat) return false
  for (const perm of seat.battlefieldCards ?? []) {
    if (cardHasRuleFn(perm, 'protectionFromOpponentsForController', seats, turnState) === true
      && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))) {
      return true
    }
  }
  return false
}

export function isProtectedPlayerFromSourceSeat(targetSeatId, sourceSeatId, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!Number.isSafeInteger(targetSeatId) || !Number.isSafeInteger(sourceSeatId)) return false
  if (targetSeatId === sourceSeatId) return false
  return playerHasProtectionFromOpponents(targetSeatId, seats, turnState, cardHasRuleFn, hasLostFn)
}

// ---------------------------------------------------------------------------
// 10. Sanctum of All (#25): trigger doubler for another Shrine when you control 6+ Shrines
// ---------------------------------------------------------------------------

export function getSanctumOfAllExtraTriggers(sourceCard, sourceSeatId, seats, turnState, cardHasRuleFn, hasLostFn, deriveFn) {
  if (!sourceCard || !Number.isSafeInteger(sourceSeatId) || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return 0
  const seat = seats.find((s) => s && s.id === sourceSeatId && !s.isEliminated)
  if (!seat) return 0
  // Check if trigger source is a Shrine
  const srcCh = typeof deriveFn === 'function' ? deriveFn(sourceCard, turnState?.continuousEffects ?? [], seats, turnState) : null
  const srcTypeLine = String(srcCh?.typeLine ?? sourceCard.type_line ?? '')
  if (!typeLineHasSubtype(srcTypeLine, 'Shrine')) return 0
  // Count Shrines and active Sanctum of All (other than sourceCard)
  let shrineCount = 0
  let sanctumCount = 0
  for (const perm of seat.battlefieldCards ?? []) {
    const ch = typeof deriveFn === 'function' ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState) : null
    const tl = String(ch?.typeLine ?? perm.type_line ?? '')
    if (typeLineHasSubtype(tl, 'Shrine')) shrineCount += 1
    if (perm.id !== sourceCard.id
      && cardHasRuleFn(perm, 'sanctumOfAllDoubler', seats, turnState) === true
      && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))) {
      sanctumCount += 1
    }
  }
  return shrineCount >= 6 ? sanctumCount : 0
}

// ---------------------------------------------------------------------------
// 11. Sanwell, Avenger Ace (#42): prevent all damage to Sanwell while an artifact creature you control is attacking
// ---------------------------------------------------------------------------

export function isSanwellDamagePrevented(targetCard, targetSeat, seats, turnState, cardHasRuleFn, hasLostFn, deriveFn) {
  if (!targetCard || !targetSeat || typeof cardHasRuleFn !== 'function') return false
  if (cardHasRuleFn(targetCard, 'sanwellPreventDamage', seats, turnState) !== true) return false
  if (typeof hasLostFn === 'function' && hasLostFn(targetCard, seats, turnState)) return false
  const attackers = Array.isArray(turnState?.attackers) ? turnState.attackers : []
  if (attackers.length === 0) return false
  const attackingIds = new Set(attackers.map((a) => a?.cardId).filter(Boolean))
  return (targetSeat.battlefieldCards ?? []).some((perm) => {
    if (!attackingIds.has(perm.id)) return false
    const ch = typeof deriveFn === 'function' ? deriveFn(perm, turnState?.continuousEffects ?? [], seats, turnState) : null
    const tl = String(ch?.typeLine ?? perm.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
    return /\bArtifact\b/i.test(tl) && /\bCreature\b/i.test(tl)
  })
}

// ---------------------------------------------------------------------------
// 12. Serra Bestiary (#70): enchanted creature's activated abilities with {T} can't be activated
// ---------------------------------------------------------------------------

export function hasEnchantedTapAbilityLock(card, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!card?.id || !Array.isArray(seats) || typeof cardHasRuleFn !== 'function') return false
  for (const seat of seats) {
    if (!seat || seat.isEliminated) continue
    for (const perm of seat.battlefieldCards ?? []) {
      if (perm.attachedToCardId !== card.id) continue
      if (cardHasRuleFn(perm, 'cantActivateTapAbilitiesOnEnchanted', seats, turnState) === true
        && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState))) {
        return true
      }
    }
  }
  return false
}

// ---------------------------------------------------------------------------
// 13. Sen Triplets (#69): opponent locked out of spells/abilities + hand revealed + controller may play/cast from their hand
// ---------------------------------------------------------------------------

export function addSenTripletsLock(turnState, controllerSeatId, targetSeatId) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId) || !Number.isSafeInteger(targetSeatId)) return
  const list = Array.isArray(turnState[SEN_TRIPLETS_SYM]) ? [...turnState[SEN_TRIPLETS_SYM]] : []
  list.push({
    controllerSeatId,
    targetSeatId,
    turnNumber: turnState.turnNumber ?? 1,
  })
  turnState[SEN_TRIPLETS_SYM] = list
}

export function getActiveSenTripletsEntries(turnState) {
  const list = turnState?.[SEN_TRIPLETS_SYM]
  if (!Array.isArray(list) || list.length === 0) return []
  const turn = turnState.turnNumber ?? 1
  return list.filter((e) => e && e.turnNumber === turn)
}

export function isSenTripletsLockedPlayer(seatId, turnState) {
  if (!Number.isSafeInteger(seatId)) return false
  return getActiveSenTripletsEntries(turnState).some((e) => e.targetSeatId === seatId)
}

export function canPlayFromSenTripletsHand(actorSeatId, ownerSeatId, turnState) {
  if (!Number.isSafeInteger(actorSeatId) || !Number.isSafeInteger(ownerSeatId)) return false
  return getActiveSenTripletsEntries(turnState).some((e) => e.controllerSeatId === actorSeatId && e.targetSeatId === ownerSeatId)
}

export function getSenTripletsAccessibleSeatIds(actorSeatId, turnState) {
  if (!Number.isSafeInteger(actorSeatId)) return []
  return [...new Set(getActiveSenTripletsEntries(turnState)
    .filter((e) => e.controllerSeatId === actorSeatId)
    .map((e) => e.targetSeatId))]
}

// ---------------------------------------------------------------------------
// 14. Storrev, Devkarin Lich (#66): track cards put into graveyard during this combat
// ---------------------------------------------------------------------------

const COMBAT_STEP_SET = new Set([
  'beginningofcombat', 'declareattackers', 'declareblockers', 'firststrikedamage', 'combatdamage', 'endofcombat',
  'beginning_of_combat', 'declare_attackers', 'declare_blockers', 'first_strike_damage', 'combat_damage', 'end_of_combat',
])

export function isInCombatPhase(turnState) {
  return COMBAT_STEP_SET.has(String(turnState?.step ?? '').toLowerCase())
}

export function recordPutIntoGraveyardThisCombat(turnState, cardId) {
  if (!turnState || typeof cardId !== 'string' || !isInCombatPhase(turnState)) return
  const set = turnState[GY_THIS_COMBAT_SYM] instanceof Set ? new Set(turnState[GY_THIS_COMBAT_SYM]) : new Set()
  set.add(cardId)
  turnState[GY_THIS_COMBAT_SYM] = set
}

export function wasPutIntoGraveyardThisCombat(turnState, cardId) {
  if (!turnState || typeof cardId !== 'string') return false
  const set = turnState[GY_THIS_COMBAT_SYM]
  return set instanceof Set && set.has(cardId)
}

export function clearPutIntoGraveyardThisCombat(turnState) {
  if (!turnState) return
  if (turnState[GY_THIS_COMBAT_SYM]) delete turnState[GY_THIS_COMBAT_SYM]
}

// ---------------------------------------------------------------------------
// 15. Territorial Hellkite (#46): track last combat's attacked opponent per creature
// ---------------------------------------------------------------------------

export function recordLastCombatAttackedOpponent(turnState, card, defenderSeatId) {
  if (!card || !Number.isSafeInteger(defenderSeatId)) return
  card.lastCombatAttacked = {
    seatId: defenderSeatId,
    turnNumber: turnState?.turnNumber ?? 1,
    exits: card.battlefieldExits ?? 0,
  }
}

export function clearLastCombatAttackedOnUnattacked(seat, turnState, attackedIds) {
  if (!seat) return
  for (const card of seat.battlefieldCards ?? []) {
    if (!attackedIds.has(card.id) && card.lastCombatAttacked) {
      delete card.lastCombatAttacked
    }
  }
}

export function getLastCombatAttackedSeatId(card) {
  if (!card?.lastCombatAttacked) return null
  if (card.lastCombatAttacked.exits !== (card.battlefieldExits ?? 0)) return null
  return Number.isSafeInteger(card.lastCombatAttacked.seatId) ? card.lastCombatAttacked.seatId : null
}

// ---------------------------------------------------------------------------
// 16. The Fallen (#33): track opponents & planeswalkers this permanent dealt damage to this game
// ---------------------------------------------------------------------------

export function recordFallenDamagedRecipient(turnState, sourceCard, targetSeatId, targetCard, targetTypeLine) {
  if (!turnState || !sourceCard?.id) return
  const hasPlayer = Number.isSafeInteger(targetSeatId)
  const isPw = Boolean(targetCard && /\bPlaneswalker\b/i.test(String(targetTypeLine ?? targetCard.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]))
  if (!hasPlayer && !isPw) return
  const exits = sourceCard.battlefieldExits ?? 0
  const key = `${sourceCard.id}:${exits}`
  const prev = turnState[FALLEN_DAMAGED_SYM]
  const map = prev && typeof prev === 'object' ? { ...prev } : {}
  const cur = map[key]
    ? { exits, seatIds: [...map[key].seatIds], planeswalkers: [...map[key].planeswalkers] }
    : { exits, seatIds: [], planeswalkers: [] }
  if (hasPlayer && !cur.seatIds.includes(targetSeatId)) {
    cur.seatIds.push(targetSeatId)
  }
  if (isPw) {
    const pwExits = targetCard.battlefieldExits ?? 0
    if (!cur.planeswalkers.some((p) => p.cardId === targetCard.id && p.exits === pwExits)) {
      cur.planeswalkers.push({ cardId: targetCard.id, exits: pwExits })
    }
  }
  map[key] = cur
  turnState[FALLEN_DAMAGED_SYM] = map
}

export function getFallenDamagedRecord(turnState, sourceCard) {
  if (!turnState || !sourceCard?.id) return null
  const exits = sourceCard.battlefieldExits ?? 0
  return turnState[FALLEN_DAMAGED_SYM]?.[`${sourceCard.id}:${exits}`] ?? null
}

// ---------------------------------------------------------------------------
// 17. Shadowbane (#28): one-shot chosen-source damage prevention shield with black-source life gain
// ---------------------------------------------------------------------------

export function addShadowbaneShield(turnState, { controllerSeatId, sourceCardId, sourceName, chosenSourceCardId, chosenSourceExits }) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId) || typeof chosenSourceCardId !== 'string') return
  const list = Array.isArray(turnState[SHADOWBANE_SHIELDS_SYM]) ? [...turnState[SHADOWBANE_SHIELDS_SYM]] : []
  list.push({
    controllerSeatId,
    sourceCardId,
    sourceName,
    chosenSourceCardId,
    chosenSourceExits,
    turnNumber: turnState.turnNumber ?? 1,
    used: false,
  })
  turnState[SHADOWBANE_SHIELDS_SYM] = list
}

export function consumeShadowbaneShield(turnState, { damageSourceCardId, damageSourceExits, damageSourceColors, targetSeatId, targetPermanentControllerSeatId, targetIsCreature }) {
  const list = turnState?.[SHADOWBANE_SHIELDS_SYM]
  if (!Array.isArray(list) || list.length === 0 || typeof damageSourceCardId !== 'string') return null
  const turn = turnState.turnNumber ?? 1
  for (const shield of list) {
    if (!shield || shield.used || shield.turnNumber !== turn) continue
    if (shield.chosenSourceCardId !== damageSourceCardId) continue
    if (Number.isSafeInteger(shield.chosenSourceExits) && Number.isSafeInteger(damageSourceExits) && shield.chosenSourceExits !== damageSourceExits) continue
    const matchesRecipient = targetSeatId === shield.controllerSeatId
      || (targetIsCreature && targetPermanentControllerSeatId === shield.controllerSeatId)
    if (!matchesRecipient) continue
    shield.used = true
    const isBlack = Array.isArray(damageSourceColors) && damageSourceColors.some((c) => String(c).toUpperCase() === 'B')
    return { controllerSeatId: shield.controllerSeatId, gainLife: isBlack }
  }
  return null
}

// ---------------------------------------------------------------------------
// 18. Wonderscape Sage (#81): check whether a land has a nonbasic land type
// ---------------------------------------------------------------------------

export function hasNonbasicLandType(card, characteristics) {
  const typeLine = String(characteristics?.typeLine ?? card?.type_line ?? '')
  const parts = typeLine.split('//', 1)[0].split(/\s+[—-]\s+/)
  if (parts.length < 2) return false
  const subPart = parts.slice(1).join(' ')
  return NONBASIC_LAND_SUBTYPES.some((st) => {
    const esc = st.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`\\b${esc}\\b`, 'i').test(subPart)
  })
}

// ---------------------------------------------------------------------------
// 19. Zevlor, Elturel Exile (#87): delayed next-spell trigger storage
// ---------------------------------------------------------------------------

export function registerZevlorNextSpell(turnState, { controllerSeatId, sourceCardId, sourceName }) {
  if (!turnState || !Number.isSafeInteger(controllerSeatId)) return
  const list = Array.isArray(turnState[ZEVLOR_NEXT_SPELL_SYM]) ? [...turnState[ZEVLOR_NEXT_SPELL_SYM]] : []
  list.push({
    controllerSeatId,
    sourceCardId,
    sourceName: sourceName ?? 'Zevlor, Elturel Exile',
    turnNumber: turnState.turnNumber ?? 1,
    consumed: false,
  })
  turnState[ZEVLOR_NEXT_SPELL_SYM] = list
}

export function consumeMatchingZevlorTriggers(turnState, controllerSeatId) {
  const list = turnState?.[ZEVLOR_NEXT_SPELL_SYM]
  if (!Array.isArray(list) || list.length === 0) return []
  const turn = turnState.turnNumber ?? 1
  const matched = []
  for (const entry of list) {
    if (!entry || entry.consumed || entry.turnNumber !== turn || entry.controllerSeatId !== controllerSeatId) continue
    entry.consumed = true
    matched.push(entry)
  }
  return matched
}

// ---------------------------------------------------------------------------
// 20. Tazri, Stalwart Survivor (#80): check if controller has Tazri static
// ---------------------------------------------------------------------------

export function seatHasTazriManaGrant(seat, seats, turnState, cardHasRuleFn, hasLostFn) {
  if (!seat || typeof cardHasRuleFn !== 'function') return false
  return (seat.battlefieldCards ?? []).some((perm) =>
    cardHasRuleFn(perm, 'tazriGrantCreatureAbilityMana', seats, turnState) === true
    && !(typeof hasLostFn === 'function' && hasLostFn(perm, seats, turnState)))
}
