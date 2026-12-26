import { randomUUID } from 'node:crypto'
import { isExiledWithEarlierObject } from '../exile-and-escape-helpers.mjs'
import { isAngelOfJubilationCostProhibited } from './mana-rules.mjs'
import { hasFirstHistoricSpellConvoke } from './layers-and-text.mjs'
import { cardTypeLineInZone } from '../object-characteristics.mjs'
import { matchesObject } from '../filters.mjs'
import { evaluateCondition, evaluateQuantity } from '../quantities.mjs'
import { cardHasRule, getCardRuleDefinition, getCardRuleDefinitionRaw, getCardSpell, getPlayerStatics } from '../../card-rules.mjs'
import { findBattlefieldCard, hasLostAllAbilities } from '../../rules-characteristics.mjs'
import { getManaPayment } from '../../rules-mana.mjs'

// Casting Keywords & Alternate Costs — shared engine helpers & ops.
// Covers: convoke/delve references, granted casting keywords (delve, emerge, madness,
// miracle, split second, demonstrate, conspire, casualty, freerunning, prowl, warp,
// graveyard sneak, jump-start), Miracle X/0, Emerge from artifact & toughness,
// cost-payment restrictions (Yasharn), self stack target tax (Kaervek's Torch),
// treasure-only mana payment (Security Rhox), sorcery damage history (Backdraft),
// and targeted ops (Crabomination, Ecological Appreciation, Niv-Mizzet Reborn,
// Prisoner's Dilemma, Sudden Substitution, Averna cascade land).


// Snapshot-safe (enumerable Symbol.for) per-turn state on turnState (RV42: survives `{ ...turnState }`, invisible to JSON snapshots).
const MATCHING_CAST_COUNTS = Symbol.for('p63aMatchingCastCounts')
const SNEAK_PAID_TURN = Symbol.for('p63aSneakPaidTurn')
const SORCERY_DAMAGE_HISTORY = Symbol.for('p63aSorceryDamageHistory')

const MANA_KEYS = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless']

const activeRule = (seats, turnState, card) => (
  hasLostAllAbilities(card, seats, turnState) ? null : getCardRuleDefinitionRaw(card)
)

const activePlayerStaticList = (seats, turnState, seatId, field) => {
  const out = []
  for (const controller of seats ?? []) {
    for (const permanent of controller.battlefieldCards ?? []) {
      const rule = activeRule(seats, turnState, permanent)
      const list = rule?.[field]
      if (!Array.isArray(list)) continue
      for (const entry of list) {
        const affected = entry.affectedPlayers ?? 'you'
        const applies = affected === 'all'
          || (affected === 'you' && controller.id === seatId)
          || (affected === 'opponents' && controller.id !== seatId)
        if (!applies) continue
        if (entry.yourTurnOnly === true && turnState?.activeSeatId !== seatId) continue
        if (entry.condition !== undefined && evaluateCondition({
          seats, turnState, bindings: {}, subject: null,
          stackObject: { controllerSeatId: controller.id, sourceCardId: permanent.id },
        }, entry.condition) !== true) continue
        out.push({ ...entry, controllerSeatId: controller.id, sourceCardId: permanent.id, sourcePermanent: permanent })
      }
    }
  }
  return out
}

// ============================================================================
// 1. Per-turn matching spell cast counters (Wild-Magic Sorcerer, Twelfth Doctor, Anhelo, Ashad)
// ============================================================================
function getTurnBucket(turnState, sym) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  const current = turnState[sym]
  if (current && current.turnNumber === turnState.turnNumber) return current
  const fresh = { turnNumber: turnState.turnNumber, counts: {} }
  turnState[sym] = fresh
  return fresh
}

export function getMatchingCastCountThisTurn(turnState, seatId, category) {
  const current = turnState?.[MATCHING_CAST_COUNTS]
  if (!current || current.turnNumber !== turnState.turnNumber) return 0
  return current.counts[`${seatId}:${category}`] ?? 0
}

export function recordP63aSpellCastCategories(turnState, seatId, { isFromExile, isNotFromHand, isInstantOrSorcery, isNonlegendaryArtifact, isNonlegendaryCreature }) {
  const bucket = getTurnBucket(turnState, MATCHING_CAST_COUNTS)
  if (!bucket) return
  const inc = (cat) => {
    const key = `${seatId}:${cat}`
    bucket.counts[key] = (bucket.counts[key] ?? 0) + 1
  }
  if (isFromExile) inc('fromExile')
  if (isNotFromHand) inc('notFromHand')
  if (isInstantOrSorcery) inc('instantOrSorcery')
  if (isNonlegendaryArtifact) inc('nonlegendaryArtifact')
  if (isNonlegendaryCreature) inc('nonlegendaryCreature')
}

export function isFirstMatchingSpellCategory(turnState, seatId, category, alreadyRecorded = false) {
  const count = getMatchingCastCountThisTurn(turnState, seatId, category)
  return alreadyRecorded ? count === 1 : count === 0
}

// ============================================================================
// 2. Sneak cost paid this turn (Karai, Future of the Foot)
// ============================================================================
export function recordSneakPaidOnPermanent(turnState, card) {
  if (!turnState || !Object.isExtensible(turnState) || typeof card?.id !== 'string') return
  const bucket = getTurnBucket(turnState, SNEAK_PAID_TURN)
  if (!bucket) return
  const key = `${card.id}:${card.battlefieldExits ?? 0}`
  bucket.counts[key] = true
}

export function wasSneakPaidThisTurn(turnState, card) {
  const current = turnState?.[SNEAK_PAID_TURN]
  if (!current || current.turnNumber !== turnState.turnNumber || typeof card?.id !== 'string') return false
  return current.counts[`${card.id}:${card.battlefieldExits ?? 0}`] === true
}

// ============================================================================
// 3. Delve & Convoke references (Ethereal Forager, Soulflayer, Everything Comes to Dust,
//    Knight-Errant of Eos, Lethal Scheme, Zephyr Singer, Teval)
// ============================================================================
export function getDelveExiledKeywords(seats, permanent, keywordList) {
  if (!permanent?.id || !Array.isArray(keywordList) || keywordList.length === 0) return []
  const wanted = new Map(keywordList.map((k) => [k.toLocaleLowerCase('en'), k]))
  const found = new Set()
  for (const seat of seats ?? []) {
    for (const card of seat.exileCards ?? []) {
      if (card.delveExiled !== true || card.exiledWithCardId !== permanent.id) continue
      if (isExiledWithEarlierObject(card, permanent.id, permanent.battlefieldExits)) continue
      if (!/\bCreature\b/i.test(cardTypeLineInZone(card))) continue
      for (const kw of card.keywords ?? []) {
        if (typeof kw !== 'string') continue
        const canon = wanted.get(kw.toLocaleLowerCase('en'))
        if (canon) found.add(canon)
      }
    }
  }
  return [...found]
}

export function snapshotConvokingCreature(card, characteristics) {
  const typeLine = characteristics?.typeLine ?? card?.type_line ?? ''
  const subtypePart = typeLine.split(/\s+[—-]\s+/)[1] ?? ''
  const subtypes = subtypePart.split(/\s+/).filter(Boolean).map((s) => s.toLocaleLowerCase('en'))
  const changeling = (characteristics?.keywords ?? card?.keywords ?? []).some(
    (k) => typeof k === 'string' && k.toLocaleLowerCase('en') === 'changeling',
  )
  return {
    id: card.id,
    exits: card.battlefieldExits ?? 0,
    subtypes,
    changeling,
  }
}

export function creatureSharesTypeWithConvoker(card, characteristics, convokers) {
  if (!Array.isArray(convokers) || convokers.length === 0) return false
  const typeLine = characteristics?.typeLine ?? card?.type_line ?? ''
  if (!/\bCreature\b/i.test(typeLine)) return false
  const isChangeling = (characteristics?.keywords ?? card?.keywords ?? []).some(
    (k) => typeof k === 'string' && k.toLocaleLowerCase('en') === 'changeling',
  )
  const subtypePart = typeLine.split(/\s+[—-]\s+/)[1] ?? ''
  const mySubtypes = new Set(subtypePart.split(/\s+/).filter(Boolean).map((s) => s.toLocaleLowerCase('en')))
  for (const convoker of convokers) {
    if (convoker.changeling) {
      if (isChangeling || mySubtypes.size > 0) return true
    } else if (isChangeling && convoker.subtypes.length > 0) {
      return true
    } else if (convoker.subtypes.some((s) => mySubtypes.has(s))) {
      return true
    }
  }
  return false
}

export function getLiveConvokingCreatures(seats, stackObject) {
  const snaps = stackObject?.convokeTappedSnapshots
  if (!Array.isArray(snaps) || snaps.length === 0) return []
  const result = []
  for (const snap of snaps) {
    const found = findBattlefieldCard(seats, snap.id)
    if (!found) continue
    if ((found.card.battlefieldExits ?? 0) !== (snap.exits ?? 0)) continue
    result.push({ card: found.card, seat: found.seat })
  }
  return result
}

// ============================================================================
// 4. Split Second (Samut, Molten Disaster, Shadow the Hedgehog, In Too Deep, Sudden Substitution)
// ============================================================================
export function spellHasSplitSecond(seats, turnState, item) {
  if (!item || item.kind !== 'spell') return false
  if (item.splitSecond === true) return true
  if (item.cardSnapshot?.keywords?.some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'split second')) {
    return true
  }
  if (!Array.isArray(seats) || !Number.isSafeInteger(item.controllerSeatId)) return false
  const statics = getPlayerStatics(seats, turnState, item.controllerSeatId)
  const spellCard = item.cardSnapshot
  const ownerSeat = seats.find((s) => s.id === item.controllerSeatId)
  if (!spellCard || !ownerSeat) return false
  return (statics.grantedSpellKeywords ?? []).some((grant) =>
    Array.isArray(grant.keywords)
    && grant.keywords.includes('Split second')
    && matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, spellCard, ownerSeat, grant.spells))
}

export function hasSplitSecondOnStack(seats, turnState) {
  return (turnState?.stack ?? []).some((item) => spellHasSplitSecond(seats, turnState, item))
}

export function controlsArtifactManaSplitSecond(seats, turnState, seatId) {
  const seat = seats?.find((s) => s.id === seatId)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((card) =>
    !hasLostAllAbilities(card, seats, turnState)
    && (activeRule(seats, turnState, card)?.artifactManaGivesSplitSecond === true
      || cardHasRule(card, 'artifactManaGivesSplitSecond')))
}

// ============================================================================
// 5. Granted Casting Keywords (Delve, Emerge, Madness, Miracle, Conspire, Casualty,
//    Demonstrate, Freerunning, Prowl, Warp, Graveyard Sneak)
// ============================================================================
export function hasGrantedSpellKeywordMatch(seats, turnState, seatId, card, keyword, {
  castZone = 'hand',
  isCastFromExile = false,
  spellNumberThisTurn = 1,
  alreadyRecorded = false,
  manaValue = card?.cmc ?? 0,
} = {}) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId) || !card) return false
  const seat = seats.find((s) => s.id === seatId)
  if (!seat) return false
  const grants = getPlayerStatics(seats, turnState, seatId).grantedSpellKeywords ?? []
  const matchedCard = { ...card, cmc: manaValue }
  return grants.some((grant) => {
    if (!Array.isArray(grant.keywords) || !grant.keywords.includes(keyword)) return false
    if (grant.fromHand && castZone !== 'hand') return false
    if (grant.fromExile && !isCastFromExile) return false
    if (grant.notFromHand && castZone === 'hand') return false
    if (grant.firstThisTurn && spellNumberThisTurn !== 1) return false
    if (grant.firstMatchingCategory && !isFirstMatchingSpellCategory(turnState, seatId, grant.firstMatchingCategory, alreadyRecorded)) {
      return false
    }
    if (grant.maxManaValue !== undefined) {
      const limit = evaluateQuantity({
        seats, turnState, bindings: {}, subject: null,
        stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId },
      }, grant.maxManaValue)
      if (!(manaValue <= limit)) return false
    }
    return matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, matchedCard, seat, grant.spells)
  })
}

export function countGrantedSpellKeywordMatches(seats, turnState, seatId, card, keyword, opts = {}) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId) || !card) return 0
  const seat = seats.find((s) => s.id === seatId)
  if (!seat) return 0
  const {
    castZone = 'hand',
    isCastFromExile = false,
    spellNumberThisTurn = 1,
    alreadyRecorded = false,
    manaValue = card?.cmc ?? 0,
  } = opts
  const grants = getPlayerStatics(seats, turnState, seatId).grantedSpellKeywords ?? []
  const matchedCard = { ...card, cmc: manaValue }
  let count = 0
  for (const grant of grants) {
    if (!Array.isArray(grant.keywords) || !grant.keywords.includes(keyword)) continue
    if (grant.fromHand && castZone !== 'hand') continue
    if (grant.fromExile && !isCastFromExile) continue
    if (grant.notFromHand && castZone === 'hand') continue
    if (grant.firstThisTurn && spellNumberThisTurn !== 1) continue
    if (grant.firstMatchingCategory && !isFirstMatchingSpellCategory(turnState, seatId, grant.firstMatchingCategory, alreadyRecorded)) {
      continue
    }
    if (grant.maxManaValue !== undefined) {
      const limit = evaluateQuantity({
        seats, turnState, bindings: {}, subject: null,
        stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId },
      }, grant.maxManaValue)
      if (!(manaValue <= limit)) continue
    }
    if (matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, matchedCard, seat, grant.spells)) {
      count += grant.keywords.filter((k) => k === keyword).length
    }
  }
  return count
}

export function getGrantedAltKeywordCost(seats, turnState, seatId, card, keyword, { zone = 'hand', spell = null } = {}) {
  if (!Array.isArray(seats) || !Number.isSafeInteger(seatId) || !card) return null
  const seat = seats.find((s) => s.id === seatId)
  if (!seat) return null
  const grants = activePlayerStaticList(seats, turnState, seatId, 'castKeywordGrants')
  for (const grant of grants) {
    if (grant.keyword !== keyword) continue
    if (grant.zone && grant.zone !== zone) continue
    if (grant.firstMatchingCategory && !isFirstMatchingSpellCategory(turnState, seatId, grant.firstMatchingCategory, false)) continue
    if (grant.cards && !matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: grant.controllerSeatId, sourceCardId: grant.sourceCardId } }, card, seat, grant.cards)) {
      continue
    }
    if (grant.useManaCost === true) {
      const def = spell ?? getCardSpell(card)
      const base = def?.cost?.mana
      if (!base || def?.cost?.noMana === true) continue
      const cloned = { ...base }
      if (Number.isSafeInteger(grant.genericReduction) && grant.genericReduction > 0) {
        cloned.generic = Math.max(0, (cloned.generic ?? 0) - grant.genericReduction)
      }
      return {
        manaCost: cloned,
        ...(Number.isSafeInteger(grant.value) ? { value: grant.value } : {}),
        ...(grant.castFromGraveyard === true ? { castFromGraveyard: true } : {}),
        granted: true,
      }
    }
    if (grant.manaCost) {
      return {
        manaCost: { ...grant.manaCost },
        ...(Number.isSafeInteger(grant.value) ? { value: grant.value } : {}),
        ...(grant.castFromGraveyard === true ? { castFromGraveyard: true } : {}),
        granted: true,
      }
    }
    if (Number.isSafeInteger(grant.value)) {
      return { value: grant.value, granted: true }
    }
    return { granted: true }
  }
  return null
}

// Falkenrath Gorger: "Each Vampire creature card you own that isn't on the battlefield has madness. The madness cost is equal to its mana cost."
export function getGrantedMadnessCost(seats, turnState, ownerSeat, card, spell = null) {
  if (!Array.isArray(seats) || !ownerSeat || !card) return null
  return getGrantedAltKeywordCost(seats, turnState, ownerSeat.id, card, 'madness', { zone: 'notBattlefield', spell })
}

export function cardHasEffectiveMadness(seats, turnState, ownerSeat, card) {
  if (!card) return false
  if (card.keywords?.some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'madness')) return true
  return getGrantedMadnessCost(seats, turnState, ownerSeat, card) !== null
}

// CR 702.35a: Madness replacement exiles the discarded card into the public exile zone
// and queues a triggered ability on the stack ("When this card is exiled this way, its
// owner may cast it by paying [cost] rather than paying its mana cost. If that player
// doesn't, they put this card into their graveyard.").
export function buildMadnessTriggeredAbility(ownerSeatId, card, exileToken = undefined) {
  return {
    id: randomUUID(),
    kind: 'triggeredAbility',
    controllerSeatId: ownerSeatId,
    ownerSeatId,
    sourceCardId: card.id,
    cardSnapshot: structuredClone(card),
    label: `Madness — ${card.name}`,
    madnessTrigger: true,
    madnessCardId: card.id,
    instructions: [{
      type: 'effectProgram',
      label: `Madness: cast ${card.name} for its madness cost, or put it into your graveyard.`,
      program: [{
        op: 'resolveMadnessTrigger',
        cardId: card.id,
        ...(typeof exileToken === 'string' ? { exileToken } : {}),
      }],
    }],
  }
}

export function exileCardForMadness(seats, seat, card) {
  if (!seat || !card) return null
  const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
  card.ownerSeatId = ownerSeatId
  const ownerSeat = (Array.isArray(seats) ? seats.find((s) => s.id === ownerSeatId && !s.isEliminated) : null) ?? seat
  const exileToken = randomUUID()
  card.madnessExiled = true
  card.madnessExileToken = exileToken
  const cardSnapshot = structuredClone(card)
  ownerSeat.exileCards ??= []
  ownerSeat.exileCards.push(card)
  ownerSeat.exileCount = ownerSeat.exileCards.length
  return {
    ownerSeat,
    ownerSeatId,
    exileToken,
    madnessEventFields: {
      madnessExiled: true,
      madnessOwnerSeatId: ownerSeatId,
      madnessExileToken: exileToken,
      madnessCardSnapshot: cardSnapshot,
    },
  }
}

export function exileCardForMadnessTrigger(turnState, seat, card, seats = null) {
  const exiled = exileCardForMadness(seats, seat, card)
  if (!exiled) return null
  const trigger = buildMadnessTriggeredAbility(exiled.ownerSeatId, card, exiled.exileToken)
  if (turnState) {
    turnState.stack ??= []
    turnState.stack.push(trigger)
  }
  return trigger
}

// Parse printed Miracle cost including {X} and {0} (Bonfire of the Damned, Entreat the Angels, Entreat the Dead)
function parsePrintedMiracleCost(card) {
  const oracle = String(card?.oracle_text ?? '')
  const m = /\bMiracle\s+((?:\{[^}]+\})+)/i.exec(oracle)
  if (!m) {
    const kc = card?.keywordCosts?.Miracle
    if (kc && typeof kc === 'object' && !Array.isArray(kc) && Object.keys(kc).length > 0) {
      return { manaCost: { ...kc }, hasX: false, xMultiplier: 0 }
    }
    return null
  }
  const tokens = [...m[1].matchAll(/\{([^}]+)\}/g)].map((x) => x[1].toUpperCase())
  const colorMap = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
  const manaCost = { generic: 0 }
  let xMultiplier = 0
  for (const tok of tokens) {
    if (tok === 'X') xMultiplier += 1
    else if (/^\d+$/.test(tok)) manaCost.generic += Number(tok)
    else if (colorMap[tok]) manaCost[colorMap[tok]] = (manaCost[colorMap[tok]] ?? 0) + 1
    else return null
  }
  return { manaCost, hasX: xMultiplier > 0, xMultiplier }
}

export function getEffectiveMiracleOffer(seats, turnState, seat, card) {
  if (!card || !seat) return null
  const printedKeyword = card.keywords?.some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'miracle')
  if (printedKeyword) {
    const parsed = parsePrintedMiracleCost(card)
    if (parsed) return parsed
  }
  if (!Array.isArray(seats)) return null
  const granted = getGrantedAltKeywordCost(seats, turnState, seat.id, card, 'miracle', { zone: 'hand' })
  if (granted?.manaCost) {
    const def = getCardSpell(card)
    const hasX = granted.useManaCost === true && def?.cost?.x === true
    return {
      manaCost: granted.manaCost,
      hasX,
      xMultiplier: hasX ? (def?.cost?.xMultiplier ?? 1) : 0,
    }
  }
  return null
}

// ============================================================================
// 6. Cost-Payment Restrictions (Yasharn, Implacable Earth)
// ============================================================================
export function isCostPaymentProhibited(seats, turnState, kind, permanent = null, characteristics = null) {
  if (!Array.isArray(seats)) return false
  if (isAngelOfJubilationCostProhibited(seats, turnState, kind, permanent, characteristics, cardHasRule, hasLostAllAbilities)) {
    return true
  }
  const hasYasharn = seats.some((seat) => (seat.battlefieldCards ?? []).some((card) =>
    !hasLostAllAbilities(card, seats, turnState)
    && (activeRule(seats, turnState, card)?.prohibitsLifeOrNonlandSacrificeCost === true
      || cardHasRule(card, 'prohibitsLifeOrNonlandSacrificeCost'))))
  if (!hasYasharn) return false
  if (kind === 'payLife') return true
  if (kind === 'sacrifice') {
    const typeLine = characteristics?.typeLine ?? permanent?.type_line ?? ''
    return !/\bLand\b/i.test(typeLine)
  }
  return false
}

// ============================================================================
// 7. Self Stack Target Tax (Kaervek's Torch)
// ============================================================================
export function getSelfStackTargetTax(seats, turnState, targetStackObjectIds) {
  if (!Array.isArray(targetStackObjectIds) || targetStackObjectIds.length === 0) return 0
  let total = 0
  const seen = new Set()
  for (const id of targetStackObjectIds) {
    if (typeof id !== 'string' || seen.has(id)) continue
    seen.add(id)
    const obj = (turnState?.stack ?? []).find((item) => item.id === id && item.kind === 'spell')
    if (!obj?.cardSnapshot) continue
    const def = getCardSpell(obj.cardSnapshot)
    const tax = def?.traits?.selfStackTargetTax
    if (Number.isSafeInteger(tax) && tax > 0) total += tax
  }
  return total
}

// ============================================================================
// 8. Treasure-only mana payment (Security Rhox)
// ============================================================================
export function getTreasureOnlyManaPayment(seat, manaCost) {
  if (!seat || !manaCost) return null
  const pool = seat.manaCounters ?? {}
  const entries = (seat.landManaProvenance ?? []).filter((entry) => entry && entry.fromTreasure === true)
  const avail = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  for (const entry of entries) {
    if (avail[entry.color] !== undefined) avail[entry.color] += 1
  }
  // Cap by actual mana currently in pool
  for (const color of Object.keys(avail)) {
    avail[color] = Math.min(avail[color], Math.max(0, pool[color] ?? 0))
  }
  const fakeSeat = { ...seat, manaCounters: avail, restrictedMana: [] }
  return getManaPayment(fakeSeat, manaCost, undefined, false, false, [fakeSeat])
}

// ============================================================================
// 9. Sorcery Damage Tracking (Backdraft)
// ============================================================================
const RECORDED_SORCERY_DAMAGE_EVENTS = new WeakSet()

export function recordSorcerySpellDamage(turnState, stackObject, amount) {
  if (!turnState || !Object.isExtensible(turnState) || !stackObject || !(amount > 0)) return
  if (stackObject.kind !== 'spell') return
  const typeLine = stackObject.cardSnapshot?.type_line ?? ''
  if (!/\bSorcery\b/i.test(typeLine)) return
  const bucket = getTurnBucket(turnState, SORCERY_DAMAGE_HISTORY)
  if (!bucket) return
  const key = stackObject.id
  const prev = bucket.counts[key] ?? {
    id: stackObject.id,
    name: stackObject.cardSnapshot?.name ?? 'Sorcery',
    controllerSeatId: stackObject.controllerSeatId,
    damage: 0,
  }
  prev.damage += amount
  bucket.counts[key] = prev
}

export function recordSorceryDamageEvents(seats, turnState, events, resolvingStackObject = null) {
  if (!turnState || !Object.isExtensible(turnState) || !Array.isArray(events) || events.length === 0) return
  for (const event of events) {
    if (!event || typeof event !== 'object' || event.type !== 'damage-dealt') continue
    if (RECORDED_SORCERY_DAMAGE_EVENTS.has(event)) continue
    const amount = Number(event.amount)
    if (!(amount > 0)) continue
    const candidateStack = (resolvingStackObject?.kind === 'spell' ? resolvingStackObject : null)
      ?? (typeof event.stackObjectId === 'string' ? (turnState.stack ?? []).find((s) => s.id === event.stackObjectId) : null)
    if (candidateStack?.kind === 'spell' && /\bSorcery\b/i.test(candidateStack.cardSnapshot?.type_line ?? '')) {
      RECORDED_SORCERY_DAMAGE_EVENTS.add(event)
      const existing = turnState[SORCERY_DAMAGE_HISTORY]?.turnNumber === turnState.turnNumber
        ? turnState[SORCERY_DAMAGE_HISTORY]?.counts?.[candidateStack.id]
        : undefined
      if (event.sourceIsSpell === true && existing && existing.damage >= amount) continue
      recordSorcerySpellDamage(turnState, candidateStack, amount)
      continue
    }
    const typeLine = String(event.sourceCardTypeLine ?? event.typeLine ?? '')
    const isSorceryEvent = (event.sourceIsSpell === true || typeof event.stackObjectId === 'string')
      && /\bSorcery\b/i.test(typeLine)
    if (isSorceryEvent) {
      RECORDED_SORCERY_DAMAGE_EVENTS.add(event)
      const spellId = String(event.stackObjectId ?? event.sourceCardId ?? `sorcery:${event.sourceName ?? 'spell'}`)
      const existing = turnState[SORCERY_DAMAGE_HISTORY]?.turnNumber === turnState.turnNumber
        ? turnState[SORCERY_DAMAGE_HISTORY]?.counts?.[spellId]
        : undefined
      if (event.sourceIsSpell === true && existing && existing.damage >= amount) continue
      const controllerSeatId = Number.isSafeInteger(event.sourceControllerSeatId)
        ? event.sourceControllerSeatId
        : Number.isSafeInteger(event.seatId) ? event.seatId : turnState.activeSeatId
      recordSorcerySpellDamage(turnState, {
        id: spellId,
        kind: 'spell',
        controllerSeatId,
        cardSnapshot: { name: event.sourceName ?? 'Sorcery', type_line: typeLine },
      }, amount)
    }
  }
}

export function getSorcerySpellsCastBySeatThisTurn(turnState, seatId) {
  const spells = (turnState?.spellsCastThisTurn ?? []).filter(
    (entry) => entry.seatId === seatId && /\bSorcery\b/i.test(entry.typeLine ?? ''),
  )
  const dmgMap = turnState?.[SORCERY_DAMAGE_HISTORY]?.turnNumber === turnState?.turnNumber
    ? Object.values(turnState[SORCERY_DAMAGE_HISTORY].counts).filter((entry) => entry.controllerSeatId === seatId)
    : []
  return { castCount: spells.length, damageEntries: dmgMap }
}

// ============================================================================
// 10. Averna, the Chaos Bloom ("As you cascade, you may put a land card from among
//     the exiled cards onto the battlefield tapped.")
// ============================================================================
export function controlsAvernaCascadeLand(seats, turnState, seatId) {
  const seat = seats?.find((s) => s.id === seatId)
  if (!seat) return false
  return (seat.battlefieldCards ?? []).some((card) =>
    !hasLostAllAbilities(card, seats, turnState)
    && (activeRule(seats, turnState, card)?.avernaCascadeLand === true
      || cardHasRule(card, 'avernaCascadeLand')))
}

// ============================================================================
// 11. Client-cast summary augmentation (getZoneSpellSummary)
// ============================================================================
export function augmentP63aZoneSpellSummary(summary, card, seats, turnState, seat, zone, spell) {
  if (!summary || !card || !seat) return summary
  const added = {}
  const effectiveZone = zone === 'exile' || zone === 'graveyard' ? zone : 'hand'
  if (hasGrantedSpellKeywordMatch(seats, turnState, seat.id, card, 'Delve', { castZone: effectiveZone })) {
    added.delve = true
  }
  if (!summary.emergeCost) {
    const gEmerge = getGrantedAltKeywordCost(seats, turnState, seat.id, card, 'emerge', { zone: effectiveZone, spell })
    if (gEmerge?.manaCost) added.emergeCost = gEmerge.manaCost
  }
  if (!summary.evokeCost) {
    const gEvoke = getGrantedAltKeywordCost(seats, turnState, seat.id, card, 'evoke', { zone: effectiveZone, spell })
    if (gEvoke?.manaCost) added.evokeCost = gEvoke.manaCost
  }
  if (!summary.convoke && hasFirstHistoricSpellConvoke(seats, turnState, seat.id, card, cardHasRule, hasLostAllAbilities)) {
    added.convoke = true
  }
  if (!summary.conspire) {
    const isFromExile = zone === 'exile'
    if (hasGrantedSpellKeywordMatch(seats, turnState, seat.id, card, 'Conspire', { castZone: effectiveZone, isCastFromExile: isFromExile })) {
      added.conspire = true
    }
  }
  if (summary.casualty === undefined) {
    const gCas = getGrantedAltKeywordCost(seats, turnState, seat.id, card, 'casualty', { zone: effectiveZone, spell })
    if (Number.isSafeInteger(gCas?.value)) added.casualty = gCas.value
  }
  if (!summary.demonstrate) {
    if (hasGrantedSpellKeywordMatch(seats, turnState, seat.id, card, 'Demonstrate', { castZone: effectiveZone })) {
      added.demonstrate = true
    }
  }
  if (!summary.freerunningCost) {
    const gFree = getGrantedAltKeywordCost(seats, turnState, seat.id, card, 'freerunning', { zone: effectiveZone, spell })
    if (gFree?.manaCost) added.freerunningCost = gFree.manaCost
  }
  if (!summary.prowlCost) {
    const gProwl = getGrantedAltKeywordCost(seats, turnState, seat.id, card, 'prowl', { zone: effectiveZone, spell })
    if (gProwl?.manaCost) added.prowlCost = gProwl.manaCost
  }
  if (!summary.warpCost && effectiveZone === 'hand') {
    const gWarp = getGrantedAltKeywordCost(seats, turnState, seat.id, card, 'warp', { zone: 'hand', spell })
    if (gWarp?.manaCost) {
      added.warp = true
      added.warpCost = gWarp.manaCost
    }
  }
  if (zone === 'graveyard' && !summary.sneakCost) {
    const gSneak = getGrantedAltKeywordCost(seats, turnState, seat.id, card, 'sneak', { zone: 'graveyard', spell })
    if (gSneak?.manaCost) {
      added.sneakCost = gSneak.manaCost
      added.sneakFromGraveyard = true
    }
  }
  if (Object.keys(added).length === 0) return summary
  return { ...summary, ...added }
}
