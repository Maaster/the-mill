// Effect-engine operations for Tickets (#384) and Stickers (#383).
//
// - `addTickets`: CR 107.17 — players get {TK} (ticket counters), respecting
//   counter-replacement effects (Vorinclex, Doubling Season, etc.).
// - `putSticker`: CR 123.3 — interactive sticker placement (choose object if
//   needed -> choose available sticker from active sheets -> choose name
//   position if name sticker -> pay {TK} -> attach & emit `sticker-placed`).

import { replacedPlayerCounterAmount } from '../../rules-state/counter-replacements.mjs'
import { deriveCardCharacteristics } from '../../rules-characteristics.mjs'
import { evaluateQuantity, QUANTITY } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET, resolveObjects, resolvePlayer, resolvePlayers } from '../refs.mjs'
import { boolean, literal, object, optional, string } from '../schema.mjs'
import {
  applyNameStickersToName,
  attachStickerToCard,
  countUniqueVowels,
  getAvailableStickersForSeat,
  getCardStickers,
  getStickerDefinition,
  splitNameWords,
} from '../stickers.mjs'
import { defineOp } from './define.mjs'

const TICKET_LIMIT = 999999
const DECLINE_VALUE = '__decline__'

const KIND_LABELS = Object.freeze({
  name: 'Name',
  ability: 'Ability',
  pt: 'P/T',
  art: 'Art',
})

function nextTimestamp(turnState) {
  if (!turnState || typeof turnState !== 'object') return 1
  const current = Number.isSafeInteger(turnState.nextContinuousEffectTimestamp)
    ? turnState.nextContinuousEffectTimestamp
    : 1
  turnState.nextContinuousEffectTimestamp = current + 1
  return current
}

function ownedBySeat(card, seatId, fallbackSeatId) {
  if (!card || typeof card !== 'object') return false
  const ownerId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : fallbackSeatId
  return ownerId === seatId
}

function collectStickerObjectCandidates(ctx, seat, chooseFrom) {
  const zone = chooseFrom?.zone ?? 'battlefield'
  const out = []
  const seen = new Set()
  const addCard = (card, holderSeatId) => {
    if (!card || typeof card.id !== 'string' || seen.has(card.id)) return
    if (!ownedBySeat(card, seat.id, holderSeatId)) return
    const derived = zone === 'battlefield'
      ? deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState)
      : null
    const typeLine = derived?.typeLine ?? card.type_line ?? ''
    if (chooseFrom?.nonland === true && /\bLand\b/i.test(typeLine)) return
    if (chooseFrom?.creature === true && !/\bCreature\b/i.test(typeLine)) return
    if (chooseFrom?.enteredThisTurn === true && card.enteredBattlefieldTurnNumber !== ctx.turnState?.turnNumber) return
    seen.add(card.id)
    out.push({ card, seatId: holderSeatId })
  }

  if (zone === 'battlefield') {
    for (const s of ctx.seats ?? []) {
      for (const perm of s.battlefieldCards ?? []) addCard(perm, s.id)
    }
  } else if (zone === 'graveyard') {
    for (const card of seat.graveyardCards ?? []) addCard(card, seat.id)
  }
  return out
}

function findOwnedCardById(ctx, seat, cardId) {
  if (typeof cardId !== 'string') return null
  for (const s of ctx.seats ?? []) {
    for (const zone of ['battlefieldCards', 'graveyardCards', 'exileCards']) {
      const found = (s[zone] ?? []).find((c) => c?.id === cardId)
      if (found && ownedBySeat(found, seat.id, s.id)) return found
    }
  }
  for (const item of ctx.turnState?.stack ?? []) {
    if (item?.cardSnapshot?.id === cardId && ownedBySeat(item.cardSnapshot, seat.id, item.ownerSeatId ?? item.controllerSeatId)) {
      return item.cardSnapshot
    }
  }
  return null
}

function formatStickerOptionLabel(sticker, free) {
  const kindLabel = KIND_LABELS[sticker.kind] ?? sticker.kind
  const costText = free || sticker.cost === 0 ? '0 {TK}' : `${sticker.cost} {TK}`
  return `[${kindLabel}] ${sticker.text} (${costText}) — ${sticker.sheetName}`.slice(0, 300)
}

function finalizeStickerPlacement(ctx, seat, targetCard, stickerDef, position, free, bindName) {
  const cost = free ? 0 : (stickerDef.cost ?? 0)
  if (cost > 0) {
    const have = Math.max(0, Number.isSafeInteger(seat.ticketCounters) ? seat.ticketCounters : 0)
    if (have < cost) return 'You do not have enough ticket counters to place that sticker.'
    seat.ticketCounters = have - cost
    ctx.events.push({
      type: 'counter-removed',
      seatId: seat.id,
      counterType: 'ticket',
      amount: cost,
      remaining: seat.ticketCounters,
    })
  }

  const timestamp = nextTimestamp(ctx.turnState)
  const placed = attachStickerToCard(targetCard, stickerDef, { timestamp, position })
  const uniqueVowels = stickerDef.kind === 'name' ? countUniqueVowels(stickerDef.text) : 0
  if (bindName) {
    ctx.bindings[bindName] = {
      id: placed.id,
      sheetName: placed.sheetName,
      kind: placed.kind,
      text: placed.text,
      cost,
      uniqueVowels,
      cardId: targetCard.id,
    }
  }
  ctx.events.push({
    type: 'sticker-placed',
    seatId: seat.id,
    cardId: targetCard.id,
    cardName: targetCard.name,
    stickerId: placed.id,
    stickerKind: placed.kind,
    stickerText: placed.text,
    sheetName: placed.sheetName,
    cost,
    sourceCardId: ctx.stackObject?.sourceCardId,
  })
  return undefined
}

function buildStickerChoiceDecision(seat, available, kind, optionalChoice, free, prompt) {
  const options = available.slice(0, 299).map((sticker) => ({
    value: sticker.id,
    label: formatStickerOptionLabel(sticker, free),
  }))
  if (optionalChoice) {
    options.push({ value: DECLINE_VALUE, label: 'Decline (do not put a sticker)' })
  }
  const kindWord = kind === 'any' ? 'a sticker' : `a ${KIND_LABELS[kind]?.toLowerCase() ?? kind} sticker`
  return {
    type: 'chooseOption',
    chooserSeatId: seat.id,
    prompt: prompt ?? `Choose ${kindWord} to put on that object.`,
    options,
  }
}

function buildNamePositionDecision(seat, targetCard, stickerDef, ctx) {
  const existingNameStickers = getCardStickers(targetCard, 'name')
  const currentName = applyNameStickersToName(targetCard.name ?? '', existingNameStickers)
  const words = splitNameWords(currentName)
  if (words.length === 0) return null
  const options = []
  for (let pos = 0; pos <= words.length; pos += 1) {
    const previewWords = [...words]
    previewWords.splice(pos, 0, stickerDef.text)
    options.push({
      value: String(pos),
      label: previewWords.join(' ').slice(0, 300),
    })
  }
  return {
    type: 'chooseOption',
    chooserSeatId: seat.id,
    prompt: `Choose where to place "${stickerDef.text}" in ${currentName}'s name.`,
    options,
  }
}

export const addTickets = defineOp({
  op: 'addTickets',
  fields: {
    players: PLAYER_SET,
    amount: QUANTITY,
  },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      const current = Number.isSafeInteger(seat.ticketCounters) ? seat.ticketCounters : 0
      const base = evaluateQuantity({ ...ctx, subject: seat }, step.amount)
      const amount = replacedPlayerCounterAmount(
        ctx.seats,
        ctx.turnState,
        seat,
        'ticket',
        base,
        { putterSeatId: ctx.stackObject?.controllerSeatId },
      )
      if (!Number.isSafeInteger(amount) || amount < 0) {
        return step.error ?? 'The ticket counter amount is invalid.'
      }
      seat.ticketCounters = Math.min(TICKET_LIMIT, current + amount)
      if (amount > 0) {
        ctx.events.push({
          type: 'counter-added',
          seatId: seat.id,
          counterType: 'ticket',
          amount,
          remaining: seat.ticketCounters,
        })
      }
    }
    return undefined
  },
  describe: () => 'get ticket counters',
})

const CHOOSE_FROM_SPEC = object({
  zone: optional(literal('battlefield', 'graveyard')),
  nonland: optional(boolean()),
  creature: optional(boolean()),
  enteredThisTurn: optional(boolean()),
})

export const putSticker = defineOp({
  op: 'putSticker',
  decides: true,
  fields: {
    player: optional(PLAYER_REF),
    objects: optional(OBJECT_SET),
    chooseFrom: optional(CHOOSE_FROM_SPEC),
    targetStackSpell: optional(boolean()),
    kind: optional(literal('any', 'name', 'ability', 'pt', 'art')),
    optional: optional(boolean()),
    free: optional(boolean()),
    maxCost: optional(QUANTITY),
    maxCostFromSourceX: optional(boolean()),
    bind: optional(BINDING_NAME),
    prompt: optional(string({ maxLength: 300 })),
  },
  execute(ctx, step, { state, answer }) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) {
      if (step.bind) ctx.bindings[step.bind] = null
      return undefined
    }
    const kind = step.kind ?? 'any'
    const optionalChoice = step.optional !== false
    const free = step.free === true
    const maxTicketCost = step.maxCostFromSourceX === true
      ? Math.max(0, Number.isSafeInteger(ctx.stackObject?.xValue)
        ? ctx.stackObject.xValue
        : Number.isSafeInteger(ctx.stackObject?.cardSnapshot?.spellXValue)
          ? ctx.stackObject.cardSnapshot.spellXValue
          : Number.isSafeInteger(resolveObjects(ctx, { source: true })[0]?.card?.spellXValue)
            ? resolveObjects(ctx, { source: true })[0].card.spellXValue
            : 0)
      : step.maxCost !== undefined
        ? Math.max(0, evaluateQuantity(ctx, step.maxCost))
        : null

    const available = getAvailableStickersForSeat(seat, ctx.seats, {
      kind,
      free,
      maxTicketCost,
      turnState: ctx.turnState,
    })

    // Stage 0: initial entry
    if (!state) {
      if (available.length === 0) {
        if (step.bind) ctx.bindings[step.bind] = null
        return undefined
      }

      if (step.chooseFrom) {
        const candidates = collectStickerObjectCandidates(ctx, seat, step.chooseFrom)
        if (candidates.length === 0) {
          if (step.bind) ctx.bindings[step.bind] = null
          return undefined
        }
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: seat.id,
            prompt: step.prompt ?? 'Choose an object you own to put a sticker on.',
            min: optionalChoice ? 0 : 1,
            max: 1,
            options: candidates.slice(0, 500).map(({ card, seatId }) => ({
              id: card.id,
              name: String(card.name ?? 'Card').slice(0, 200),
              cardName: String(card.name ?? 'Card').slice(0, 200),
              seatId,
            })),
          },
          state: { stage: 'selectObject' },
        }
      }

      // Direct target object (e.g. `{ source: true }` or stack spell for Sticker Kicker)
      let targetCard = null
      let targetHolderSeatId = seat.id
      if (step.targetStackSpell === true && typeof ctx.stackObject?.eventStackObjectId === 'string') {
        const stackItem = (ctx.turnState?.stack ?? []).find((item) => item?.id === ctx.stackObject.eventStackObjectId)
        if (stackItem?.cardSnapshot) {
          targetCard = stackItem.cardSnapshot
          targetHolderSeatId = stackItem.ownerSeatId ?? stackItem.controllerSeatId
        }
      } else {
        const resolved = step.objects ? resolveObjects(ctx, step.objects) : []
        targetCard = resolved[0]?.card ?? null
        targetHolderSeatId = resolved[0]?.seat?.id ?? seat.id
        if (!targetCard && step.objects?.source === true && ctx.stackObject?.cardSnapshot) {
          targetCard = ctx.stackObject.cardSnapshot
          targetHolderSeatId = ctx.stackObject.ownerSeatId ?? ctx.stackObject.controllerSeatId
        }
      }
      if (!targetCard || !ownedBySeat(targetCard, seat.id, targetHolderSeatId)) {
        if (step.bind) ctx.bindings[step.bind] = null
        return undefined
      }
      return {
        decision: buildStickerChoiceDecision(seat, available, kind, optionalChoice, free, step.prompt),
        state: { stage: 'selectSticker', cardId: targetCard.id },
      }
    }

    // Stage 1: object chosen
    if (state.stage === 'selectObject') {
      if (!answer || answer.type !== 'chooseObjects' || !Array.isArray(answer.cardIds)) {
        return 'Choose an object for the sticker.'
      }
      if (answer.cardIds.length === 0) {
        if (!optionalChoice) return 'You must choose an object.'
        if (step.bind) ctx.bindings[step.bind] = null
        return undefined
      }
      const chosenCardId = answer.cardIds[0]
      const targetCard = findOwnedCardById(ctx, seat, chosenCardId)
      if (!targetCard) return 'Choose an eligible object you own.'
      return {
        decision: buildStickerChoiceDecision(seat, available, kind, optionalChoice, free, step.prompt),
        state: { stage: 'selectSticker', cardId: targetCard.id },
      }
    }

    // Stage 2: sticker chosen
    if (state.stage === 'selectSticker') {
      if (!answer || answer.type !== 'chooseOption' || typeof answer.value !== 'string') {
        return 'Choose a sticker.'
      }
      if (answer.value === DECLINE_VALUE) {
        if (!optionalChoice) return 'You must choose a sticker.'
        if (step.bind) ctx.bindings[step.bind] = null
        return undefined
      }
      const stickerDef = getStickerDefinition(answer.value)
      if (!stickerDef || !available.some((item) => item.id === stickerDef.id)) {
        return 'Choose an available sticker from your sticker sheets.'
      }
      const targetCard = findOwnedCardById(ctx, seat, state.cardId)
      if (!targetCard) {
        if (step.bind) ctx.bindings[step.bind] = null
        return undefined
      }
      if (stickerDef.kind === 'name') {
        const posDecision = buildNamePositionDecision(seat, targetCard, stickerDef, ctx)
        if (posDecision) {
          return {
            decision: posDecision,
            state: { stage: 'selectPosition', cardId: targetCard.id, stickerId: stickerDef.id },
          }
        }
        return finalizeStickerPlacement(ctx, seat, targetCard, stickerDef, 0, free, step.bind)
      }
      return finalizeStickerPlacement(ctx, seat, targetCard, stickerDef, null, free, step.bind)
    }

    // Stage 3: name sticker word position chosen
    if (state.stage === 'selectPosition') {
      if (!answer || answer.type !== 'chooseOption' || typeof answer.value !== 'string') {
        return 'Choose where to place the name sticker.'
      }
      const pos = Number.parseInt(answer.value, 10)
      if (!Number.isSafeInteger(pos) || pos < 0) return 'Choose a valid position in the name.'
      const stickerDef = getStickerDefinition(state.stickerId)
      const targetCard = findOwnedCardById(ctx, seat, state.cardId)
      if (!stickerDef || !targetCard) {
        if (step.bind) ctx.bindings[step.bind] = null
        return undefined
      }
      return finalizeStickerPlacement(ctx, seat, targetCard, stickerDef, pos, free, step.bind)
    }

    return undefined
  },
  describe: () => 'put a sticker on an object',
})
