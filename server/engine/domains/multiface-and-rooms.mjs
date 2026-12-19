import { isTransformingCard } from '../../faces/face-facts.mjs'
import { craftMaterialsOf } from '../craft.mjs'
import { getDamageEventsThisTurn } from '../damage-history.mjs'
import { isExiledWithObject } from '../exile-and-escape-helpers.mjs'
import { getRoomDoorFaces, getUnlockedRoomDoors, controlledUnlockedRoomDoorNames, cardSharesNameWithControlledRoom } from '../../faces/room-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities } from '../../rules-characteristics.mjs'
import { matchesObject } from '../filters.mjs'
import { printedColors } from '../object-characteristics.mjs'

// Transforming / Convert / More Than Meets the Eye / Sorcery-front & Land-to-Land DFC helpers.


// Zones from which More Than Meets the Eye (CR 702.162a) may cast a card converted:
// any castable zone that does not already impose a conflicting alternative cost.
export const MTMTE_CASTABLE_ZONES = Object.freeze([
  'hand', 'commander', 'libraryTop', 'graveyardPermission', 'landImpulse', 'ubaMask',
])

export function canUseMoreThanMeetsTheEye(card, definition, sourceZone, choices = {}, effectCastOffer = null) {
  if (!definition?.castOptions?.moreThanMeetsTheEye) return false
  if ((card?.card_faces?.length ?? 0) < 2) return false
  if (!card.keywords?.some((keyword) => typeof keyword === 'string'
    && keyword.toLocaleLowerCase('en') === 'more than meets the eye')) return false
  if (MTMTE_CASTABLE_ZONES.includes(sourceZone)) return true
  // An effect offer that doesn't already override the mana cost with an alternative cost (CR 118.9a).
  if (sourceZone === 'effect' && effectCastOffer && !effectCastOffer.withoutPayingManaCost && !effectCastOffer.manaCost) {
    return true
  }
  return false
}

// Transforming card whose front face is an Instant/Sorcery (Esper Origins, Startled Awake)
// and whose back face is a permanent.
export function isTransformingSpellFront(card, definition) {
  return isTransformingCard(card)
    && /^(?:Instant|Sorcery)\b/.test(card?.card_faces?.[0]?.type_line ?? '')
    && !definition?.faces?.[0]?.permanentSpell
    && Array.isArray(definition?.faces?.[0]?.abilities)
    && definition.faces[0].abilities.some((ability) => ability?.kind === 'spell')
    && Boolean(definition?.faces?.[1]?.permanentSpell)
}

// Transforming card whose front AND back faces are both Lands (Havengul Laboratory // Havengul Mystery).
export function isTransformingLandToLand(card, definition) {
  return isTransformingCard(card)
    && /\bLand\b/.test(card?.card_faces?.[0]?.type_line ?? '')
    && /\bLand\b/.test(card?.card_faces?.[1]?.type_line ?? '')
    && !definition?.faces?.[0]?.permanentSpell
    && !definition?.faces?.[1]?.permanentSpell
}

// Snapshot-safe per-turn resolution counter for triggered abilities ("If this is the Nth time
// this ability has resolved this turn", e.g. Prowl, Pursuit Vehicle; Sephiroth, Fabled SOLDIER).
// Stored under an enumerable Symbol on `turnState` so JSON snapshots stay untouched and `{ ...turnState }` keeps it.
const ABILITY_RESOLUTIONS_THIS_TURN = Symbol.for('mtg.p62c.abilityResolutionsThisTurn')

function abilityResolutionKey(stackObject) {
  if (stackObject?.kind !== 'triggeredAbility' || typeof stackObject.sourceCardId !== 'string') return null
  const exits = Number.isSafeInteger(stackObject.cardSnapshot?.battlefieldExits)
    ? stackObject.cardSnapshot.battlefieldExits : 0
  const label = String(stackObject.instructions?.[0]?.label || stackObject.label || '')
  return `${stackObject.sourceCardId}\0${exits}\0${label}`
}

export function recordAbilityResolutionThisTurn(turnState, stackObject) {
  if (!turnState || !Object.isExtensible(turnState)) return 0
  const key = abilityResolutionKey(stackObject)
  if (!key) return 0
  const current = turnState[ABILITY_RESOLUTIONS_THIS_TURN]
  const counts = current && current.turnNumber === turnState.turnNumber ? { ...current.counts } : {}
  counts[key] = (counts[key] ?? 0) + 1
  turnState[ABILITY_RESOLUTIONS_THIS_TURN] = { turnNumber: turnState.turnNumber, counts }
  return counts[key]
}

export function abilityResolutionCountThisTurn(turnState, stackObject) {
  const key = abilityResolutionKey(stackObject)
  if (!key) return 0
  const current = turnState?.[ABILITY_RESOLUTIONS_THIS_TURN]
  if (!current || current.turnNumber !== turnState?.turnNumber) return 0
  return current.counts?.[key] ?? 0
}

// Count of distinct mana values among nontoken cards exiled with the resolving object's source (Azor's Gateway).
export function linkedExileDistinctManaValuesCount(ctx) {
  const sourceId = ctx.stackObject?.sourceCardId
  if (typeof sourceId !== 'string') return 0
  const live = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((entry) => entry.id === sourceId)
  const stackObject = ctx.stackObject?.cardSnapshot ? ctx.stackObject
    : live ? { ...ctx.stackObject, cardSnapshot: live } : ctx.stackObject
  const values = new Set()
  for (const seat of ctx.seats) {
    for (const card of seat.exileCards ?? []) {
      if (card.isToken === true || !isExiledWithObject(card, stackObject)) continue
      const mv = Number.isSafeInteger(card.cmc) ? card.cmc : 0
      values.add(mv)
    }
  }
  return values.size
}

// Count of distinct colors (W, U, B, R, G) among exiled cards used to craft the source (Sunbird Effigy).
export function craftedDistinctColorsCount(ctx) {
  const sourceId = ctx.stackObject?.sourceCardId
  if (typeof sourceId !== 'string') return 0
  const source = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((entry) => entry.id === sourceId)
  if (!source) return 0
  const colors = new Set()
  for (const card of craftMaterialsOf(ctx.seats, source)) {
    for (const color of Array.isArray(card.colors) ? card.colors : []) {
      const upper = String(color).toUpperCase()
      if (/^[WUBRG]$/.test(upper)) colors.add(upper)
    }
  }
  return colors.size
}

// Per-object permanent flag set by an effect (cleared on transform or leaving the battlefield; Huatli ch. II, Jin-Gitaxias ch. I).
export function markSourceFlag(card, flag) {
  if (!card || typeof flag !== 'string' || !flag) return
  card.sourceFlags = [...new Set([...(Array.isArray(card.sourceFlags) ? card.sourceFlags : []), flag])]
}

export function hasSourceFlag(ctx, flag) {
  const sourceId = ctx.stackObject?.sourceCardId
  if (typeof sourceId !== 'string' || typeof flag !== 'string') return false
  const card = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((entry) => entry.id === sourceId)
  return Array.isArray(card?.sourceFlags) && card.sourceFlags.includes(flag)
}

// Snapshot-safe per-turn tracker for "Do this only once each turn" on optional ("you may") abilities
// (Jennifer Walters // The Sensational She-Hulk): tracks whether the player actually chose yes this turn.
const ABILITY_DONE_THIS_TURN = Symbol.for('mtg.p62c.abilityDoneThisTurn')

export function markAbilityDoneThisTurn(turnState, stackObject) {
  if (!turnState || !Object.isExtensible(turnState)) return
  const key = abilityResolutionKey(stackObject)
  if (!key) return
  const current = turnState[ABILITY_DONE_THIS_TURN]
  const keys = current && current.turnNumber === turnState.turnNumber && Array.isArray(current.keys) ? current.keys : []
  turnState[ABILITY_DONE_THIS_TURN] = { turnNumber: turnState.turnNumber, keys: keys.includes(key) ? keys : [...keys, key].slice(-100) }
}

export function isAbilityDoneThisTurn(turnState, stackObject) {
  const key = abilityResolutionKey(stackObject)
  if (!key) return false
  const current = turnState?.[ABILITY_DONE_THIS_TURN]
  return Boolean(current && current.turnNumber === turnState?.turnNumber && Array.isArray(current.keys) && current.keys.includes(key))
}

// Total combat damage dealt directly to `seatId` this turn (Sidequest: Play Blitzball).
export function combatDamageDealtToSeatThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return 0
  return getDamageEventsThisTurn(turnState)
    .filter((entry) => entry.combatDamage === true && entry.targetSeatId === seatId && typeof entry.targetCardId !== 'string')
    .reduce((total, entry) => total + (Number.isSafeInteger(entry.amount) ? entry.amount : 0), 0)
}

// Snapshot-safe per-turn tracker for "opponent who attacked you or a planeswalker you control this turn"
// (Unstable Glyphbridge // Sandswirl Wanderglyph).
const ATTACKED_SEAT_OR_PW_THIS_TURN = Symbol.for('mtg.p62c.attackedSeatOrPwThisTurn')

export function recordAttackedPlayerOrPlaneswalkerThisTurn(turnState, attackerSeatId, attacks, seats) {
  if (!turnState || !Object.isExtensible(turnState) || !Number.isSafeInteger(attackerSeatId)) return
  const current = turnState[ATTACKED_SEAT_OR_PW_THIS_TURN]
  const bySeat = current && current.turnNumber === turnState.turnNumber ? { ...current.bySeat } : {}
  const defenders = new Set(bySeat[attackerSeatId] ?? [])
  for (const { seat, attack } of attacks ?? []) {
    if (seat?.id !== attackerSeatId) continue
    if (!Number.isSafeInteger(attack?.defenderSeatId) || attack.defenderSeatId === attackerSeatId) continue
    if (!attack.defenderCardId) {
      defenders.add(attack.defenderSeatId)
      continue
    }
    const defSeat = (seats ?? []).find((entry) => entry.id === attack.defenderSeatId)
    const defCard = (defSeat?.battlefieldCards ?? []).find((entry) => entry.id === attack.defenderCardId)
    if (defCard && /\bPlaneswalker\b/i.test(String(defCard.type_line ?? ''))) {
      defenders.add(attack.defenderSeatId)
    }
  }
  bySeat[attackerSeatId] = [...defenders]
  turnState[ATTACKED_SEAT_OR_PW_THIS_TURN] = { turnNumber: turnState.turnNumber, bySeat }
}

export function attackedSeatOrPlaneswalkerThisTurn(turnState, attackerSeatId, defenderSeatId) {
  const current = turnState?.[ATTACKED_SEAT_OR_PW_THIS_TURN]
  if (!current || current.turnNumber !== turnState?.turnNumber) return false
  return Array.isArray(current.bySeat?.[attackerSeatId]) && current.bySeat[attackerSeatId].includes(defenderSeatId)
}

// General additive engine helpers and ops for Split, Adventure/Omen, MDFC, and Rooms (#351).


export { controlledUnlockedRoomDoorNames, cardSharesNameWithControlledRoom }

const TAP_MANA_UNTIL_EOT_SYMBOL = Symbol.for('mtg.p62d.tapManaUntilEndOfTurn')

// CR 709.5: count total unlocked doors among Room permanents controlled by `seatId`.
export function countUnlockedRoomDoors(seats, seatId) {
  const seat = (seats ?? []).find((candidate) => candidate.id === seatId)
  if (!seat) return 0
  let total = 0
  for (const card of seat.battlefieldCards ?? []) {
    if (!getRoomDoorFaces(card)) continue
    total += getUnlockedRoomDoors(card).length
  }
  return total
}

// CR 709.5: count different names among unlocked doors of Room permanents controlled by `seatId`.
export function countDistinctUnlockedRoomDoorNames(seats, seatId) {
  return controlledUnlockedRoomDoorNames(seats, seatId).size
}

// CR 709.5e: whether an activated ability represents unlocking a locked Room door.
export function isUnlockDoorAbility(ability) {
  const list = [
    ...(Array.isArray(ability?.instructions) ? ability.instructions : []),
    ...(Array.isArray(ability?.effect) ? ability.effect : []),
  ]
  return list.some((instruction) =>
    instruction?.type === 'effectProgram'
    && Array.isArray(instruction.program)
    && instruction.program.some((step) => step?.op === 'unlockDoor'))
}

// Sum of generic unlock-cost reductions from active permanents controlled by `actorSeatId`
// (e.g., "Unlock costs you pay cost {1} less", Inquisitive Glimmer).
export function unlockCostReductionForSeat(seats, turnState, actorSeatId, getCardRuleDefinition) {
  const seat = (seats ?? []).find((candidate) => candidate.id === actorSeatId)
  if (!seat || typeof getCardRuleDefinition !== 'function') return 0
  let total = 0
  for (const permanent of seat.battlefieldCards ?? []) {
    if (hasLostAllAbilities(permanent, seats, turnState)) continue
    const statics = getCardRuleDefinition(permanent)?.playerStatics
    if (!Array.isArray(statics)) continue
    for (const entry of statics) {
      if (entry?.players !== 'you') continue
      if (Number.isSafeInteger(entry.unlockCostReduction) && entry.unlockCostReduction > 0) {
        total += entry.unlockCostReduction
      }
    }
  }
  return total
}

// Count distinct creatures controlled by `seatId` that dealt combat damage to a player this turn
// (even if those creatures have since left the battlefield or changed controllers).
export function countCreaturesDealtCombatDamageToPlayerThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return 0
  const ids = new Set()
  for (const entry of getDamageEventsThisTurn(turnState)) {
    if (entry.combatDamage !== true) continue
    if (entry.sourceControllerSeatId !== seatId) continue
    if (!Number.isSafeInteger(entry.targetSeatId)) continue
    if (typeof entry.sourceCardId !== 'string' || !entry.sourceCardId) continue
    if (!/\bCreature\b/i.test(String(entry.sourceTypeLine ?? ''))) continue
    ids.add(entry.sourceCardId)
  }
  return ids.size
}

// Count different mana values among cards owned by `seatId` in exile matching optional
// `counterType` and `nonland` filters (e.g., Kianne's study counters in exile).
export function countDistinctManaValuesInExile(seats, seatId, { counterType, nonland = false } = {}) {
  if (!Number.isSafeInteger(seatId)) return 0
  const values = new Set()
  for (const seat of seats ?? []) {
    for (const card of seat.exileCards ?? []) {
      const ownerId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      if (ownerId !== seatId) continue
      if (nonland && /\bLand\b/i.test(String(card.card_faces?.[0]?.type_line ?? card.type_line ?? ''))) continue
      if (typeof counterType === 'string' && counterType.length > 0) {
        const amount = Number.isSafeInteger(card.counters?.[counterType]) ? card.counters[counterType] : 0
        if (amount <= 0) continue
      }
      const mv = Number.isSafeInteger(card.cmc) ? card.cmc : Number.isFinite(card.mana_value) ? card.mana_value : 0
      values.add(mv)
    }
  }
  return values.size
}

// Count distinct colors of the first card in `bindingName` (live or last-known information).
export function countBoundCardColors(ctx, bindingName) {
  const raw = ctx.bindings?.[bindingName]
  const entry = Array.isArray(raw) ? raw[0] : raw
  const cardId = typeof entry === 'string' ? entry : entry?.cardId
  if (typeof cardId !== 'string' || !cardId) return 0
  const onField = findBattlefieldCard(ctx.seats ?? [], cardId)
  if (onField) {
    const chars = deriveCardCharacteristics(onField.card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
    return new Set((chars.colors ?? []).filter((c) => ['W', 'U', 'B', 'R', 'G'].includes(c))).size
  }
  const lki = (ctx.turnState?.lastKnownInformation ?? []).findLast((item) => item?.cardId === cardId)
  if (lki) {
    const colors = Array.isArray(lki.colors) ? lki.colors : Array.isArray(lki.characteristics?.colors) ? lki.characteristics.colors : printedColors(lki.card ?? lki)
    return new Set(colors.filter((c) => ['W', 'U', 'B', 'R', 'G'].includes(c))).size
  }
  for (const seat of ctx.seats ?? []) {
    for (const zone of ['graveyardCards', 'exileCards', 'handCards', 'mainDeck']) {
      const card = (seat[zone] ?? []).find((item) => item.id === cardId)
      if (card) return new Set(printedColors(card).filter((c) => ['W', 'U', 'B', 'R', 'G'].includes(c))).size
    }
  }
  return 0
}

// Check if the card held by `bindingName` is currently in any exile zone (CR 400.7: matches id + exile presence).
export function isBoundCardInExile(ctx, bindingName) {
  const raw = ctx.bindings?.[bindingName]
  const entry = Array.isArray(raw) ? raw[0] : raw
  const cardId = typeof entry === 'string' ? entry : entry?.cardId
  if (typeof cardId !== 'string' || !cardId) return false
  return (ctx.seats ?? []).some((seat) => (seat.exileCards ?? []).some((card) => card.id === cardId))
}

// Read counter count of `counterType` on a bound card currently in exile.
export function countersOnBoundExiledCard(ctx, bindingName, counterType) {
  const raw = ctx.bindings?.[bindingName]
  const entry = Array.isArray(raw) ? raw[0] : raw
  const cardId = typeof entry === 'string' ? entry : entry?.cardId
  if (typeof cardId !== 'string' || !cardId) return 0
  for (const seat of ctx.seats ?? []) {
    const card = (seat.exileCards ?? []).find((item) => item.id === cardId)
    if (card) return Number.isSafeInteger(card.counters?.[counterType]) ? card.counters[counterType] : 0
  }
  return 0
}

// Temporary until-end-of-turn triggered mana additions when tapping matching permanents for mana
// (e.g., "Until end of turn, whenever you tap a Mountain for mana, add an additional {R}").
export function recordTemporaryTapManaAddition(turnState, seatId, filter, mana) {
  if (!turnState || typeof turnState !== 'object') return
  const turn = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0
  const existing = Array.isArray(turnState[TAP_MANA_UNTIL_EOT_SYMBOL])
    ? turnState[TAP_MANA_UNTIL_EOT_SYMBOL].filter((entry) => entry.turnNumber === turn)
    : []
  Object.defineProperty(turnState, TAP_MANA_UNTIL_EOT_SYMBOL, {
    value: [...existing, { turnNumber: turn, seatId, filter: structuredClone(filter), mana: structuredClone(mana) }].slice(-50),
    writable: true,
    enumerable: true,
    configurable: true,
  })
}

export function temporaryTapManaAdditions(seats, turnState, card, seat) {
  if (!turnState || !card || !seat) return []
  const turn = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0
  const entries = turnState[TAP_MANA_UNTIL_EOT_SYMBOL]
  if (!Array.isArray(entries) || entries.length === 0) return []
  const additions = []
  for (const entry of entries) {
    if (entry.turnNumber !== turn || (entry.seatId !== null && entry.seatId !== seat.id)) continue
    const ctx = { seats, turnState, bindings: {}, subject: null, stackObject: { controllerSeatId: seat.id, sourceCardId: card.id } }
    if (matchesObject(ctx, card, seat, entry.filter)) additions.push(entry.mana)
  }
  return additions
}

// CR 106.12b / 614.1a: product of mana multipliers for tapping a basic land for mana
// (e.g., Virtue of Strength: "If you tap a basic land for mana, it produces three times as much of that mana instead.").
export function basicLandManaMultiplier(seats, turnState, land, controllerSeat, getCardRuleDefinition) {
  if (!land || !controllerSeat || typeof getCardRuleDefinition !== 'function') return 1
  const chars = deriveCardCharacteristics(land, turnState?.continuousEffects ?? [], seats, turnState)
  const head = String(chars.typeLine ?? land.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  if (!/\bBasic\b/i.test(head) || !/\bLand\b/i.test(head)) return 1
  let factor = 1
  for (const permanent of controllerSeat.battlefieldCards ?? []) {
    if (hasLostAllAbilities(permanent, seats, turnState)) continue
    const rules = getCardRuleDefinition(permanent)?.manaAndLayerRules
    if (!Array.isArray(rules)) continue
    for (const rule of rules) {
      if (Number.isSafeInteger(rule?.basicLandManaMultiplier) && rule.basicLandManaMultiplier > 1) {
        factor = Math.min(256, factor * rule.basicLandManaMultiplier)
      }
    }
  }
  return factor
}

// Graveyard cast permission validity helper supporting `endOfCurrentTurn` (default) and `endOfNextTurn`.
export function isGraveyardCastPermissionActive(permission, actorSeatId, turnState) {
  if (!permission || permission.controllerSeatId !== actorSeatId) return false
  const currentTurn = Number.isSafeInteger(turnState?.turnNumber) ? turnState.turnNumber : 0
  if (permission.duration === 'endOfNextTurn') {
    const grantedTurn = Number.isSafeInteger(permission.grantedAtTurnNumber) ? permission.grantedAtTurnNumber : -1
    if (currentTurn < grantedTurn) return false
    if (permission.expired === true) return false
    // Expires at the end of the controller's next turn (tracked via `expiresAfterControllerTurnNumber`).
    if (Number.isSafeInteger(permission.expiresAfterControllerTurnNumber)) {
      return currentTurn <= permission.expiresAfterControllerTurnNumber
    }
    return true
  }
  return permission.grantedAtTurnNumber === currentTurn
}

// Update `endOfNextTurn` graveyard cast permissions when a controller's turn begins or ends.
export function updateEndOfNextTurnGraveyardPermissions(seats, activeSeatId, turnNumber, phase = 'begin') {
  for (const seat of seats ?? []) {
    for (const card of seat.graveyardCards ?? []) {
      const perm = card.graveyardCastPermission
      if (!perm || perm.duration !== 'endOfNextTurn') continue
      if (phase === 'begin' && perm.controllerSeatId === activeSeatId
        && Number.isSafeInteger(perm.grantedAtTurnNumber) && turnNumber > perm.grantedAtTurnNumber
        && !Number.isSafeInteger(perm.expiresAfterControllerTurnNumber)) {
        perm.expiresAfterControllerTurnNumber = turnNumber
      } else if (phase === 'end' && perm.controllerSeatId === activeSeatId
        && Number.isSafeInteger(perm.expiresAfterControllerTurnNumber)
        && turnNumber >= perm.expiresAfterControllerTurnNumber) {
        delete card.graveyardCastPermission
      }
    }
  }
}

// Return shallow copy of card with added permanent-spell card types (e.g., Secret Arcade:
// "permanent spells you control are enchantments in addition to their other types").
export function withAddedPermanentSpellTypes(card, addedTypes = []) {
  if (!card || !Array.isArray(addedTypes) || addedTypes.length === 0) return card
  const typeLine = String(card.type_line ?? '')
  const [head = '', tail] = typeLine.split(/\s+[—-]\s+/, 2)
  if (!/\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i.test(head) || /\bLand\b/i.test(head)) return card
  const missing = addedTypes.filter((type) => !new RegExp(`\\b${type}\\b`, 'i').test(head))
  if (missing.length === 0) return card
  const nextHead = `${head.trim()} ${missing.join(' ')}`.trim()
  return { ...card, type_line: tail !== undefined ? `${nextHead} — ${tail}` : nextHead }
}
