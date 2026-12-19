// Shared context, seat-order, binding, slot, decision, and characteristic helpers
// for CR-domain effect operations.

import { getPlayerStatics } from '../../../card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCreatureTypes,
  hasEveryCreatureType,
  hasLostAllAbilities,
} from '../../../rules-characteristics.mjs'
import { ALL_CARD_TYPES } from '../../domains/choices-and-players.mjs'
import { parsePrintedManaCost } from '../../domains/cost-and-static-modifiers.mjs'
import { defineOp as baseDefineOp } from '../define.mjs'
import { lookupCardAcrossZones } from './op-zone-helpers.mjs'
import {
  COLORED_MANA,
  MANA_COLOR_LABELS,
  MANA_COLORS,
  MANA_SYMBOL_BY_COLOR,
} from '../../../../shared/mana-cost.ts'

export { MANA_COLORS }

export const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']

export const COLOR_OPTIONS = Object.freeze(
  COLORED_MANA.map((color) => ({ value: MANA_SYMBOL_BY_COLOR[color], label: MANA_COLOR_LABELS[color] })),
)

export const COLOR_NAME_OPTIONS = COLORED_MANA.map((color) => ({
  value: color,
  label: `${MANA_COLOR_LABELS[color]} ({${MANA_SYMBOL_BY_COLOR[color]}})`,
}))

export const STOP_VALUE = '__stop__'

export const TEMP_CARDS_SYM = Symbol.for('mtg.p65d.tempCards')

export function adaptP64fDecision(ctx, raw) {
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.type === 'string') return raw
  const chooserSeatId = Number(raw.chooserSeatId ?? ctx.stackObject?.controllerSeatId ?? 1)
  const prompt = String(raw.prompt ?? 'Make a choice.').slice(0, 300)
  if (raw.kind === 'may') {
    return {
      type: 'yesNo',
      chooserSeatId,
      prompt,
      yesLabel: String(raw.yesLabel ?? 'Yes').slice(0, 120),
      noLabel: String(raw.noLabel ?? 'No').slice(0, 120),
    }
  }
  if (raw.kind === 'chooseOption') {
    const options = (raw.options ?? []).map((o) => ({
      value: String(o?.value ?? o?.id ?? '').slice(0, 80),
      label: String(o?.label ?? o?.name ?? o?.value ?? '').slice(0, 300),
    }))
    if (options.length === 0) return null
    return { type: 'chooseOption', chooserSeatId, prompt, options }
  }
  if (raw.kind === 'choosePlayer') {
    const rawIds = raw.seatIds ?? raw.players ?? raw.options ?? []
    const options = rawIds.map((entry) => {
      const sid = Number(typeof entry === 'object' ? (entry.seatId ?? entry.id) : entry)
      const seat = (ctx.seats ?? []).find((s) => s.id === sid)
      return {
        seatId: sid,
        name: String(seat?.playerName ?? seat?.name ?? `Player ${sid}`).slice(0, 120),
      }
    }).filter((o) => Number.isSafeInteger(o.seatId))
    if (options.length === 0) return null
    return { type: 'choosePlayer', chooserSeatId, prompt, optional: Boolean(raw.optional), options }
  }
  if (raw.kind === 'chooseCards' || raw.kind === 'chooseObjects') {
    let options = []
    if (Array.isArray(raw.cards)) {
      options = raw.cards.map((c) => ({
        id: String(c.cardId ?? c.id),
        name: String(c.name ?? 'Card').slice(0, 200),
        seatId: Number(c.ownerSeatId ?? c.seatId ?? chooserSeatId),
        ...(Number.isSafeInteger(c.power) ? { power: c.power } : {}),
        ...(Number.isSafeInteger(c.manaValue) ? { manaValue: c.manaValue } : {}),
      }))
    } else if (Array.isArray(raw.cardIds)) {
      options = raw.cardIds.map((cid) => {
        const found = lookupCardAcrossZones(ctx.seats, cid)
        const card = found?.card
        return {
          id: String(cid),
          name: String(card?.name ?? 'Card').slice(0, 200),
          seatId: Number(found?.seat?.id ?? chooserSeatId),
        }
      })
    } else if (Array.isArray(raw.options)) {
      options = raw.options.map((o) => ({
        id: String(o.id ?? o.cardId),
        name: String(o.name ?? 'Card').slice(0, 200),
        seatId: Number(o.seatId ?? o.ownerSeatId ?? chooserSeatId),
      }))
    }
    if (options.length === 0) return null
    const min = Math.max(0, Math.min(Number(raw.min ?? (raw.optional ? 0 : 1)), options.length))
    const max = Math.max(1, Math.min(Number(raw.max ?? Math.max(1, options.length)), Math.max(1, options.length)))
    return {
      type: 'chooseObjects',
      chooserSeatId,
      prompt,
      min,
      max,
      options,
      ...(raw.maxTotalManaValue !== undefined ? { maxTotalManaValue: raw.maxTotalManaValue } : {}),
      ...(raw.maxTotalPower !== undefined ? { maxTotalPower: raw.maxTotalPower } : {}),
    }
  }
  if (raw.kind === 'chooseNumber') {
    return {
      type: 'chooseNumber',
      chooserSeatId,
      prompt,
      min: Number(raw.min ?? 0),
      max: Number(raw.max ?? 99),
    }
  }
  return raw
}

export function apnapSeats(ctx, startSeatId = ctx.turnState?.activeSeatId) {
  const active = ctx.seats.filter((s) => !s.isEliminated)
  if (active.length === 0) return []
  const startIdx = active.findIndex((s) => s.id === startSeatId)
  if (startIdx <= 0) return active
  return [...active.slice(startIdx), ...active.slice(0, startIdx)]
}

export function canPermanentBeSacrificed(card, seats, turnState) {
  const ch = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
  if (ch?.cantBeSacrificed === true) return false
  if (Number.isSafeInteger(card.cantBeSacrificedTurnNumber) && card.cantBeSacrificedTurnNumber === turnState?.turnNumber) return false
  return true
}

export function cardManaValue(card) {
  if (!card) return 0
  if (Number.isFinite(card.cmc)) return Math.max(0, Math.floor(card.cmc))
  if (Number.isFinite(card.manaValue)) return Math.max(0, Math.floor(card.manaValue))
  const raw = String(card.mana_cost ?? card.card_faces?.[0]?.mana_cost ?? '')
  if (!raw) return 0
  const cost = parsePrintedManaCost(raw)
  const parsed = (cost.generic ?? 0) + (cost.white ?? 0) + (cost.blue ?? 0) + (cost.black ?? 0)
    + (cost.red ?? 0) + (cost.green ?? 0) + (cost.colorless ?? 0)
  if (parsed > 0) return parsed
  let total = 0
  for (const m of raw.matchAll(/\{([^}]+)\}/g)) {
    const sym = m[1]
    if (/^\d+$/.test(sym)) total += Number.parseInt(sym, 10)
    else if (sym === 'X' || sym === 'Y' || sym === 'Z') total += 0
    else if (sym.includes('/')) {
      const parts = sym.split('/')
      const num = parts.find((p) => /^\d+$/.test(p))
      total += num ? Number.parseInt(num, 10) : 1
    } else total += 1
  }
  return total
}

export function cardsShareCreatureType(cardA, chA, cardB, chB) {
  if (hasEveryCreatureType(cardA, chA) || hasEveryCreatureType(cardB, chB)) {
    const typesA = hasEveryCreatureType(cardA, chA) ? ['__ALL__'] : getCreatureTypes(cardA, chA)
    const typesB = hasEveryCreatureType(cardB, chB) ? ['__ALL__'] : getCreatureTypes(cardB, chB)
    return typesA.length > 0 && typesB.length > 0
  }
  const setA = new Set(getCreatureTypes(cardA, chA).map((t) => t.toLowerCase()))
  if (setA.size === 0) return false
  return getCreatureTypes(cardB, chB).some((t) => setA.has(t.toLowerCase()))
}

export function defineAdaptedOp(spec) {
  if (!spec.decides) return baseDefineOp(spec)
  const innerExecute = spec.execute
  return baseDefineOp({
    ...spec,
    execute(ctx, step, runtimeResume = {}) {
      const flatResume = {
        state: runtimeResume.state,
        ...(runtimeResume.state ?? {}),
        answer: normalizeP64fAnswer(runtimeResume.answer),
      }
      const res = innerExecute(ctx, step, flatResume)
      if (res?.suspend) {
        const { decision: rawDecision, ...stateFields } = res.suspend
        const decision = adaptP64fDecision(ctx, rawDecision)
        if (!decision) return undefined
        return { decision, state: stateFields }
      }
      return res
    },
  })
}

export function extractCardTypes(typeLine) {
  const front = String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+|—/, 1)[0]
  const found = new Set()
  for (const t of CARD_TYPES) {
    if (new RegExp(`\\b${t}\\b`, 'i').test(front)) found.add(t)
  }
  if (/\bTribal\b/i.test(front)) found.add('Kindred')
  return found
}

export function getAllOpponents(ctx, seatId) {
  return (ctx.seats ?? []).filter((s) => s.id !== seatId && !s.isEliminated)
}

export function getCardTypesFromLine(typeLine) {
  const front = String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return ALL_CARD_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(front))
}

export function getEffectiveCardPower(ctx, card) {
  const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
  return Number.isSafeInteger(chars?.power) ? chars.power : 0
}

export function getEffectiveCardToughness(ctx, card) {
  const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
  return Number.isSafeInteger(chars?.toughness) ? chars.toughness : 0
}

export function getEntryOrSourceCard(ctx, explicitId) {
  if (typeof explicitId === 'string') {
    const found = findBattlefieldCard(ctx.seats, explicitId)?.card
    if (found) return found
  }
  const sourceId = ctx.stackObject?.sourceCardId
  if (typeof sourceId === 'string') {
    const found = findBattlefieldCard(ctx.seats, sourceId)?.card
    if (found) return found
  }
  if (ctx.stackObject?.enteringCard && typeof ctx.stackObject.enteringCard === 'object') {
    return ctx.stackObject.enteringCard
  }
  return ctx.stackObject?.cardSnapshot ?? null
}

export function getSourceExits(ctx) {
  const srcId = ctx.stackObject?.sourceCardId
  if (typeof srcId !== 'string') return 0
  const live = findBattlefieldCard(ctx.seats, srcId)
  if (live) return live.card.battlefieldExits ?? 0
  const lki = getSourceLki(ctx)
  return lki?.card?.battlefieldExits ?? ctx.stackObject?.cardSnapshot?.battlefieldExits ?? 0
}

export function getSourceLki(ctx) {
  const sourceId = ctx.stackObject?.sourceCardId
  if (typeof sourceId !== 'string') return null
  return (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e?.cardId === sourceId) ?? null
}

export function getStackObjectByIdOrLki(turnState, id) {
  if (typeof id !== 'string') return null
  return (turnState.stack ?? []).find((item) => item.id === id)
    ?? (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === id && entry.stackObject)?.stackObject
    ?? null
}

export function getTargetCardsFromStack(ctx) {
  const ids = []
  for (const t of ctx.stackObject?.targets ?? []) {
    if (typeof t?.cardId === 'string' && !ids.includes(t.cardId)) ids.push(t.cardId)
  }
  return ids
}

export function getTempStash(turnState) {
  if (!turnState[TEMP_CARDS_SYM]) turnState[TEMP_CARDS_SYM] = {}
  return turnState[TEMP_CARDS_SYM]
}

export function isCreatureCard(card) {
  const front = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0]
  return /\bCreature\b/i.test(front)
}

export function isCreatureTypeLine(typeLine) {
  const front = String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return /\bCreature\b/i.test(front)
}

export function isLandCard(card) {
  const front = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0]
  return /\bLand\b/i.test(front)
}

export function isLandTypeLine(typeLine) {
  const front = String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return /\bLand\b/i.test(front)
}

export function isLostCheck(card, seats, turnState) {
  return hasLostAllAbilities(card, seats, turnState)
}

export function isPermanentCard(card) {
  const front = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0]
  return /\b(Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(front)
}

export function isPermanentTypeLine(typeLine) {
  const front = String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(front)
}

export function liveSeatsInTurnOrder(seats, turnState, startSeatId) {
  const ordered = (seats ?? []).filter((s) => s && !s.isEliminated && s.resumeToken)
  if (ordered.length <= 1) return ordered
  const dir = turnState?.turnOrderReversed === true ? -1 : 1
  const startIdx = ordered.findIndex((s) => s.id === startSeatId)
  const idx0 = startIdx >= 0 ? startIdx : 0
  const out = []
  for (let i = 0; i < ordered.length; i += 1) {
    out.push(ordered[(idx0 + i * dir + ordered.length * 10) % ordered.length])
  }
  return out
}

export function normalizeP64fAnswer(rawAnswer) {
  if (!rawAnswer || typeof rawAnswer !== 'object') return rawAnswer
  if (rawAnswer.type === 'yesNo') {
    const accepted = rawAnswer.value === 'yes' || rawAnswer.accepted === true
    return { ...rawAnswer, accepted, yes: accepted }
  }
  if (rawAnswer.type === 'chooseObjects') {
    const cardIds = Array.isArray(rawAnswer.cardIds) ? rawAnswer.cardIds
      : Array.isArray(rawAnswer.values) ? rawAnswer.values : []
    return { ...rawAnswer, cardIds, values: cardIds }
  }
  if (rawAnswer.type === 'choosePlayer') {
    const seatId = Number.isSafeInteger(rawAnswer.seatId) ? rawAnswer.seatId : null
    return { ...rawAnswer, seatId, value: seatId }
  }
  if (rawAnswer.type === 'chooseNumber') {
    const number = Number(rawAnswer.value ?? rawAnswer.number)
    return { ...rawAnswer, number, value: number }
  }
  return rawAnswer
}

export function opponentsInTurnOrder(ctx, controllerSeatId = ctx.stackObject.controllerSeatId) {
  return seatsInTurnOrder(ctx, controllerSeatId, { liveOnly: true }).filter((s) => s.id !== controllerSeatId)
}

export function parseStat(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim())
  return 0
}

export function permanentTypeOf(typeLine) {
  const front = String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  if (/\bCreature\b/i.test(front)) return 'creature'
  if (/\bPlaneswalker\b/i.test(front)) return 'planeswalker'
  if (/\bArtifact\b/i.test(front)) return 'artifact'
  if (/\bEnchantment\b/i.test(front)) return 'enchantment'
  if (/\bBattle\b/i.test(front)) return 'battle'
  if (/\bLand\b/i.test(front)) return 'land'
  return undefined
}

export function pickCardId(answer) {
  if (Array.isArray(answer?.cardIds) && typeof answer.cardIds[0] === 'string') return answer.cardIds[0]
  if (typeof answer?.value === 'string' && answer.value !== 'decline' && answer.value !== 'none') return answer.value
  return null
}

export function pickedIds(answer) {
  if (Array.isArray(answer?.cardIds)) return answer.cardIds.filter((v) => typeof v === 'string')
  if (Array.isArray(answer?.values)) return answer.values.filter((v) => typeof v === 'string')
  if (typeof answer?.value === 'string' && answer.value !== 'decline' && answer.value !== 'none') return [answer.value]
  return []
}

export function readBoundCardIds(ctx, bindingName) {
  if (typeof bindingName !== 'string') return []
  const raw = ctx.bindings?.[bindingName]
  const list = Array.isArray(raw) ? raw : raw ? [raw] : []
  return list.map((e) => (typeof e === 'string' ? e : e?.cardId)).filter((id) => typeof id === 'string' && id.length > 0)
}

export function readBoundNumber(ctx, bindingName) {
  const raw = ctx.bindings?.[bindingName]
  const entry = Array.isArray(raw) ? raw[0] : raw
  if (typeof entry === 'number' && Number.isFinite(entry)) return entry
  if (typeof entry?.value === 'number' && Number.isFinite(entry.value)) return entry.value
  return 0
}

export function readBoundString(ctx, bindingName) {
  if (typeof bindingName !== 'string') return null
  const raw = ctx.bindings?.[bindingName]
  const entry = Array.isArray(raw) ? raw[0] : raw
  if (typeof entry === 'string') return entry
  if (typeof entry?.value === 'string') return entry.value
  return null
}

export function readFirstCardId(ctx, bindingName, slotValue) {
  if (typeof slotValue === 'string' && slotValue.length > 0) return slotValue
  if (typeof bindingName !== 'string') return null
  const bound = ctx.bindings?.[bindingName]
  const first = Array.isArray(bound) ? bound[0] : bound
  return first?.cardId ?? first?.value ?? null
}

export function seatCanSearch(ctx, seatId) {
  return getPlayerStatics(ctx.seats, ctx.turnState, seatId).cantSearchLibraries !== true
}

export function seatsInTurnOrder(ctx, startSeatId = ctx.stackObject?.controllerSeatId ?? ctx.turnState?.activeSeatId, { liveOnly = false } = {}) {
  const live = (ctx.seats ?? [])
    .filter((s) => s && !s.isEliminated && (!liveOnly || Boolean(s.resumeToken)))
    .sort((a, b) => a.id - b.id)
  const idx = live.findIndex((s) => s.id === startSeatId)
  return idx > 0 ? [...live.slice(idx), ...live.slice(0, idx)] : live
}

export function seatTotalMana(seat) {
  const pool = seat?.manaCounters ?? seat?.manaPool ?? {}
  let total = 0
  for (const key of MANA_COLORS) {
    const val = Number(pool[key] ?? 0)
    if (Number.isFinite(val) && val > 0) total += val
  }
  return total
}

export function selectedIdsFromAnswer(answer) {
  if (Array.isArray(answer?.cardIds)) return answer.cardIds.filter((id) => typeof id === 'string')
  if (Array.isArray(answer?.selectedCardIds)) return answer.selectedCardIds.filter((id) => typeof id === 'string')
  if (typeof answer?.value === 'string' && answer.value) return [answer.value]
  return []
}

export function sharesCardType(typeLineA, typeLineB) {
  const a = extractCardTypes(typeLineA)
  const b = extractCardTypes(typeLineB)
  for (const t of a) if (b.has(t)) return true
  return false
}

export function slotCardId(ctx) {
  const v = slotVal(ctx, 'targetCardId')
  return typeof v === 'string' && v !== 'targetCard' ? v : undefined
}

export function slotCardIds(ctx) {
  const arr = slotVal(ctx, 'targetCardIds')
  if (Array.isArray(arr)) return arr
  const single = slotCardId(ctx)
  return single ? [single] : []
}

export function slotSeatId(ctx) {
  const v = slotVal(ctx, 'targetSeatId')
  return Number.isSafeInteger(v) ? v : undefined
}

export function slotSeatIds(ctx) {
  const arr = slotVal(ctx, 'targetSeatIds')
  if (Array.isArray(arr)) return arr
  const single = slotSeatId(ctx)
  return Number.isSafeInteger(single) ? [single] : []
}

export function slotStackId(ctx) {
  const v = slotVal(ctx, 'targetStackObjectId') ?? slotVal(ctx, 'stackObjectId')
  return typeof v === 'string' && v !== 'targetStackObject' && v !== 'targetStackObjectId' ? v : undefined
}

export function slotVal(ctx, key) {
  const inst = ctx.legacyInstruction
  if (inst && inst[key] !== undefined && inst[key] !== null) return inst[key]
  return ctx.stackObject?.[key]
}

export function targetCardIdsOf(ctx) {
  if (Array.isArray(ctx.instruction?.targetCardIds)) return ctx.instruction.targetCardIds
  if (Array.isArray(ctx.stackObject?.targetCardIds)) return ctx.stackObject.targetCardIds
  return (ctx.stackObject?.targets ?? []).map((t) => t?.cardId).filter(Boolean)
}

export function typeHead(card) {
  return String(card?.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
}
