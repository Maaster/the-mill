// Comprehensive Rules domain effect operations: layers-pt-type-color.

import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCreatureTypes,
  hasEveryCreatureType,
  isCreature,
} from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import {
  adjustPermanentCounterForRules,
  destroyPermanentForRules,
  exilePermanentForRules,
  getRuntimeArray,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { noteLastingControl } from '../../../rules-state/control-effects.mjs'
import { destroyCreatureForRules } from '../../../rules-state/rules-destruction.mjs'
import { createTokensForRules } from '../../../rules-state/rules-tokens.mjs'
import { isLegalTarget } from '../../../rules-targeting.mjs'
import { shuffleCards } from '../../../table/library-actions.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  canPermanentBeSacrificed,
  CARD_TYPES,
  cardManaValue,
  cardsShareCreatureType,
  defineAdaptedOp,
  getEffectiveCardPower,
  isLandTypeLine,
  normalizeP64fAnswer,
  pickCardId,
  seatsInTurnOrder,
  slotStackId,
  slotVal,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import {
  discardOne,
  lookupCardAcrossZones,
  movePermanentControl,
  putCardInHand,
  putCardsOnLibraryBottomRandom,
} from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

const COLORS = ['White', 'Blue', 'Black', 'Red', 'Green']

function getCardTypesFromLine_2(typeLine) {
  const front = String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
  return CARD_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(front))
}

// ---------------------------------------------------------------------------
// 34. Wyll's Reversal (#67): Roll d20 + greatest power among creatures you
//     control; 1-14 may choose new targets; 15+ may choose new targets, copy, may choose new targets for copy.
// ---------------------------------------------------------------------------
const p64eWyllsReversal = defineOp({
  op: 'p64eWyllsReversal',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const targetStackId = slotStackId(ctx)
    const stackObj = (ctx.turnState.stack ?? []).find((o) => o.id === targetStackId)
    if (!stackObj) return undefined
    const phase = resume?.state?.phase ?? 'roll'
    const legalNewTargetOptions = (obj) => {
      const opts = [{ value: 'keep', label: 'Keep current targets' }]
      const spec = obj.instructions?.find((i) => Array.isArray(i?.targets) && i.targets.length > 0)?.targets?.[0] ?? obj.targets?.[0]
      if (!spec) {
        // Fallback for legacy single-target damage/spell instructions without explicit targets array
        for (const s of ctx.seats) {
          if (!s.isEliminated) opts.push({ value: `seat:${s.id}`, label: `Target Seat ${s.id}` })
        }
        return opts
      }
      if (spec.seatId && (spec.requirePlayer || spec.requireAnyDamageTarget || spec.requireOpponent)) {
        for (const s of ctx.seats) {
          if (s.isEliminated) continue
          if (isLegalTarget(ctx.seats, ctx.turnState, { ...spec, seatId: s.id, cardId: undefined }, obj.controllerSeatId, obj.cardSnapshot)) {
            opts.push({ value: `seat:${s.id}`, label: `Target Seat ${s.id}` })
          }
        }
      }
      if (spec.cardId) {
        for (const s of ctx.seats) {
          for (const p of s.battlefieldCards ?? []) {
            if (isLegalTarget(ctx.seats, ctx.turnState, { ...spec, cardId: p.id, seatId: undefined }, obj.controllerSeatId, obj.cardSnapshot)) {
              opts.push({ value: `card:${p.id}`, label: `Target ${p.name}` })
            }
          }
        }
      }
      return opts
    }
    const rewriteProgramTarget = (node, oldSeatId, oldCardId, newSeatId, newCardId) => {
      if (Array.isArray(node)) return node.map((x) => rewriteProgramTarget(x, oldSeatId, oldCardId, newSeatId, newCardId))
      if (!node || typeof node !== 'object') return node
      const out = { ...node }
      if (newSeatId !== undefined) {
        if (out.targetSeatId === oldSeatId || (oldCardId && out.targetCardId === oldCardId)) {
          out.targetSeatId = newSeatId
          delete out.targetCardId
        }
        if (out.seat === oldSeatId) out.seat = newSeatId
      } else if (newCardId !== undefined) {
        if (out.targetCardId === oldCardId || (Number.isSafeInteger(oldSeatId) && out.targetSeatId === oldSeatId)) {
          out.targetCardId = newCardId
          delete out.targetSeatId
        }
      }
      for (const [k, v] of Object.entries(out)) {
        if (v && typeof v === 'object') out[k] = rewriteProgramTarget(v, oldSeatId, oldCardId, newSeatId, newCardId)
      }
      return out
    }
    const applyChoice = (obj, val) => {
      if (typeof val !== 'string' || val === 'keep') return
      const isSeat = val.startsWith('seat:')
      const newSeatId = isSeat ? Number.parseInt(val.slice(5), 10) : undefined
      const newCardId = val.startsWith('card:') ? val.slice(5) : undefined
      const oldSeatId = obj.targetSeatId ?? obj.instructions?.find((i) => Number.isSafeInteger(i?.targetSeatId))?.targetSeatId
      const oldCardId = obj.targetCardId ?? obj.instructions?.find((i) => typeof i?.targetCardId === 'string')?.targetCardId
      if (isSeat) {
        obj.targetSeatId = newSeatId
        obj.targetCardId = undefined
        for (const t of obj.targets ?? []) {
          if (t && typeof t === 'object') {
            t.seatId = newSeatId
            delete t.cardId
          }
        }
      } else if (newCardId) {
        obj.targetCardId = newCardId
        obj.targetSeatId = undefined
        for (const t of obj.targets ?? []) {
          if (t && typeof t === 'object') {
            t.cardId = newCardId
            delete t.seatId
          }
        }
      }
      for (const inst of obj.instructions ?? []) {
        if (!inst || typeof inst !== 'object') continue
        if (isSeat) {
          if (inst.targetSeatId !== undefined || inst.targetCardId !== undefined) {
            inst.targetSeatId = newSeatId
            delete inst.targetCardId
          }
        } else if (newCardId) {
          if (inst.targetCardId !== undefined || inst.targetSeatId !== undefined) {
            inst.targetCardId = newCardId
            delete inst.targetSeatId
          }
        }
        if (Array.isArray(inst.program)) {
          inst.program = rewriteProgramTarget(inst.program, oldSeatId, oldCardId, newSeatId, newCardId)
        }
      }
    }
    if (phase === 'roll') {
      const greatestPower = (controller.battlefieldCards ?? [])
        .filter((p) => isCreature(p, deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
        .reduce((max, p) => Math.max(max, getEffectiveCardPower(ctx, p)), 0)
      const rawRoll = randomInt(1, 21)
      const total = rawRoll + greatestPower
      ctx.events.push({ type: 'die-rolled', seatId: controller.id, sides: 20, result: rawRoll, modifier: greatestPower })
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `Wyll's Reversal (rolled ${rawRoll} + ${greatestPower} = ${total}): choose new target for ${stackObj.cardSnapshot?.name ?? 'target'}?`,
          options: legalNewTargetOptions(stackObj),
        },
        state: { phase: 'afterRedirect', copyIt: total >= 15 },
      }
    }
    if (phase === 'afterRedirect') {
      const val = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      applyChoice(stackObj, val)
      if (!resume.state.copyIt) return undefined
      const copy = {
        ...structuredClone(stackObj),
        id: randomUUID(),
        controllerSeatId: controller.id,
        isCopy: true,
      }
      const selfIdx = (ctx.turnState.stack ?? []).findIndex((o) => o.id === ctx.stackObject.id)
      if (selfIdx >= 0) ctx.turnState.stack.splice(selfIdx, 0, copy)
      else ctx.turnState.stack.push(copy)
      ctx.events.push({ type: 'spell-copied', seatId: controller.id, cardId: copy.sourceCardId, stackObjectId: copy.id })
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `Wyll's Reversal (15+): choose new target for the copy of ${copy.cardSnapshot?.name ?? 'target'}?`,
          options: legalNewTargetOptions(copy),
        },
        state: { phase: 'afterCopyRedirect', copyId: copy.id },
      }
    }
    const copyObj = (ctx.turnState.stack ?? []).find((o) => o.id === resume.state.copyId)
    if (copyObj) {
      applyChoice(copyObj, resume.answer?.value ?? resume.answer?.selectedValues?.[0])
    }
    return undefined
  },
  describe: () => "Wyll's Reversal roll d20 + greatest power, redirect, and on 15+ copy and redirect",
})

// ---------------------------------------------------------------------------
// 19. Cruel Entertainment (#58): two distinct target players control each other's next turn
// ---------------------------------------------------------------------------
const p64fCruelEntertainment = defineAdaptedOp({
  op: 'p64fCruelEntertainment',
  fields: {
    firstSlot: string({ maxLength: 64 }),
    secondSlot: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const firstId = ctx.stackObject?.[step.firstSlot] ?? ctx.stackObject?.targets?.[0]?.seatId
    const secondId = ctx.stackObject?.[step.secondSlot] ?? ctx.stackObject?.targets?.[1]?.seatId
    const first = ctx.seats.find((s) => s.id === firstId && s.resumeToken && !s.isEliminated)
    const second = ctx.seats.find((s) => s.id === secondId && s.resumeToken && !s.isEliminated)
    if (!first || !second || first.id === second.id) return undefined
    const pending = getRuntimeArray(ctx.turnState, 'pendingPlayerControlEffects')
    pending.push(
      { controllerSeatId: first.id, targetSeatId: second.id, afterTurnNumber: ctx.turnState.turnNumber },
      { controllerSeatId: second.id, targetSeatId: first.id, afterTurnNumber: ctx.turnState.turnNumber },
    )
    return undefined
  },
  describe: () => 'Cruel Entertainment mutual next-turn player control',
})

// ============================================================================
// #54 Chromatic Armor: Put a sleight counter on this Aura and choose a color.
// ============================================================================
const p65aChromaticArmorActivate = defineOp({
  op: 'p65aChromaticArmorActivate',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const aura = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!seat || !aura) return undefined
    if (resume?.state) {
      const chosen = String(resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? 'White')
      aura.card.chosenColor = chosen
      return undefined
    }
    adjustPermanentCounterForRules(aura.seat, aura.card, 'sleight', 1, ctx.events, ctx.turnState)
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: 'Chromatic Armor: Choose a color.',
        options: COLORS.map((c) => ({ value: c, label: c })),
      },
      state: { auraCardId: aura.card.id },
    }
  },
})

// ============================================================================
// #68 Starlight Spectacular: Choose creatures you control one at a time until
//     each creature you control has been chosen. Each gets +1/+1 EOT for each
//     creature chosen before it.
// ============================================================================
const p65aStarlightSpectacular = defineOp({
  op: 'p65aStarlightSpectacular',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined

    const finishBuffs = (order) => {
      for (let i = 1; i < order.length; i += 1) {
        const entry = findBattlefieldCard(ctx.seats, order[i])
        if (!entry) continue
        pushContinuous(ctx, {
          targetCardId: entry.card.id,
          targetExits: entry.card.battlefieldExits ?? 0,
          duration: 'untilEndOfTurn',
          createdTurnNumber: ctx.turnState.turnNumber ?? 1,
          layer: 'powerToughnessModify',
          operation: { type: 'modifyPowerToughness', power: i, toughness: i },
        })
      }
    }

    let order = []
    let remaining = []
    if (resume?.state) {
      order = [...resume.state.order]
      remaining = [...resume.state.remaining]
      const picked = resume.answer?.cardIds?.[0] ?? resume.answer?.selectedCardIds?.[0] ?? resume.answer?.value
      const idx = remaining.findIndex((c) => c.id === picked)
      if (idx >= 0) {
        const [item] = remaining.splice(idx, 1)
        order.push(item.id)
      } else if (remaining.length > 0) {
        const [item] = remaining.splice(0, 1)
        order.push(item.id)
      }
    } else {
      remaining = (seat.battlefieldCards ?? [])
        .filter((p) => isCreature(p, deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
        .map((p) => ({ id: p.id, name: p.name, seatId: seat.id }))
    }

    if (remaining.length <= 1) {
      if (remaining.length === 1) order.push(remaining[0].id)
      finishBuffs(order)
      return undefined
    }

    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: seat.id,
        prompt: `Starlight Spectacular: Choose creature #${order.length + 1} in line (gets +${order.length}/+${order.length}).`,
        min: 1,
        max: 1,
        options: remaining,
      },
      state: { order, remaining },
    }
  },
})

// ---------------------------------------------------------------------------
// 16. Chaotic Transformation (#67): exile up to 5 targets (one per type),
//     each exiled permanent's controller reveals until card sharing a type -> battlefield, shuffles
// ---------------------------------------------------------------------------
const p65bChaoticTransformation = defineOp({
  op: 'p65bChaoticTransformation',
  fields: {
    objects: optional(OBJECT_SET),
  },
  execute(ctx, step) {
    const slotIds = step.objects !== undefined
      ? resolveObjects(ctx, step.objects).map((e) => e.card?.id ?? e.cardId)
      : (ctx.stackObject?.targets ?? []).map((t) => t?.cardId)
    const targetIds = [...new Set(slotIds.filter((id) => typeof id === 'string' && id.length > 0))]
    const exiledRecords = []
    for (const cardId of targetIds) {
      const found = findBattlefieldCard(ctx.seats, cardId)
      if (!found) continue
      const ch = deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const types = getCardTypesFromLine_2(ch?.typeLine ?? found.card.type_line)
      const controllerSeatId = found.seat.id
      const exiled = exilePermanentForRules(ctx.seats, ctx.turnState, cardId)
      if (exiled?.event) ctx.events.push(exiled.event)
      // Verify it actually left the battlefield
      if (!findBattlefieldCard(ctx.seats, cardId)) {
        exiledRecords.push({ controllerSeatId, types })
      }
    }
    for (const rec of exiledRecords) {
      const seat = ctx.seats.find((s) => s.id === rec.controllerSeatId && !s.isEliminated)
      if (!seat || rec.types.length === 0) continue
      const deck = seat.mainDeck ?? []
      const revealed = []
      let hit = null
      while (deck.length > 0) {
        const top = deck.pop()
        seat.deckCount = deck.length
        const cardTypes = getCardTypesFromLine_2(top.type_line)
        notePublicReveals(ctx.turnState, [{ seatId: seat.id, cardId: top.id, name: top.name, typeLine: top.type_line ?? '' }])
        if (cardTypes.some((t) => rec.types.includes(t))) {
          hit = top
          break
        }
        revealed.push(top)
      }
      if (hit) {
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, hit, ctx.events, 'library')
      }
      if (revealed.length > 0) {
        deck.push(...revealed)
        seat.deckCount = deck.length
      }
      shuffleCards(deck)
    }
    return undefined
  },
  describe: () => 'exile targets and for each permanent exiled, reveal until a card shares a card type and put it onto the battlefield',
})

// ---------------------------------------------------------------------------
// 11. Doran, Besieged by Time (#52): +X/+X until EOT where X = |power - toughness|
// ---------------------------------------------------------------------------
const p65bDoranPump = defineOp({
  op: 'p65bDoranPump',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    for (const entry of resolveObjects(ctx, step.objects)) {
      const found = findBattlefieldCard(ctx.seats, entry.card?.id ?? entry.cardId)
      if (!found) continue
      const ch = deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!Number.isFinite(ch?.power) || !Number.isFinite(ch?.toughness)) continue
      const diff = Math.abs(ch.power - ch.toughness)
      if (diff <= 0) continue
      pushContinuous(ctx, {
        sourceCardId: ctx.stackObject.sourceCardId,
        controllerSeatId: ctx.stackObject.controllerSeatId,
        duration: 'untilEndOfTurn',
        turnNumber: ctx.turnState.turnNumber,
        layer: 'powerToughnessModify',
        targetCardId: found.card.id,
        operation: { type: 'modifyPowerToughness', power: diff, toughness: diff },
      })
    }
    return undefined
  },
  describe: () => 'give creature +X/+X until end of turn where X is |power - toughness|',
})

// ---------------------------------------------------------------------------
// 9. Radagast the Brown (#41): look at top X, reveal creature not sharing a creature type
//    with any creature you control -> hand, rest on bottom random
// ---------------------------------------------------------------------------
const p65bRadagastLook = defineOp({
  op: 'p65bRadagastLook',
  decides: true,
  fields: {
    count: QUANTITY,
  },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const deck = seat.mainDeck ?? []

    if (!resume.state) {
      const n = Math.max(0, Math.min(deck.length, evaluateQuantity(ctx, step.count)))
      if (n <= 0) return undefined
      const looked = []
      for (let i = 0; i < n; i += 1) {
        looked.push(deck.pop())
      }
      seat.deckCount = deck.length
      // Collect creature types controlled by seat
      let controlsChangeling = false
      const controlledTypes = new Set()
      for (const perm of seat.battlefieldCards ?? []) {
        const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(perm, ch)) continue
        if (hasEveryCreatureType(perm, ch)) {
          controlsChangeling = true
          break
        }
        for (const t of getCreatureTypes(perm, ch)) controlledTypes.add(t.toLowerCase())
      }
      const eligible = looked.filter((c) => {
        if (!/\bCreature\b/i.test(String(c.type_line ?? '').split('//', 1)[0])) return false
        if (controlsChangeling) return false
        if (hasEveryCreatureType(c, null)) return controlledTypes.size === 0
        const types = getCreatureTypes(c, null)
        return !types.some((t) => controlledTypes.has(t.toLowerCase()))
      })
      if (eligible.length === 0) {
        putCardsOnLibraryBottomRandom(seat, looked)
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: 'You may reveal a creature card that doesn\'t share a creature type with a creature you control and put it into your hand.',
          min: 0,
          max: 1,
          options: eligible.map((c) => ({
            id: c.id,
            cardName: c.name,
            name: c.name,
            seatId: seat.id,
            zone: 'library',
            manaValue: cardManaValue(c),
          })),
        },
        state: { looked },
      }
    }

    const looked = resume.state.looked ?? []
    const chosenId = pickCardId(resume.answer)
    const rest = []
    for (const c of looked) {
      if (chosenId && c.id === chosenId) {
        notePublicReveals(ctx.turnState, [{ seatId: seat.id, cardId: c.id, name: c.name, typeLine: c.type_line ?? '' }])
        putCardInHand(seat, c)
      } else {
        rest.push(c)
      }
    }
    putCardsOnLibraryBottomRandom(seat, rest)
    return undefined
  },
  describe: () => 'look at top X cards, optionally reveal a creature with a new creature type to hand, rest on bottom',
})

// ============================================================================
// 21. p65cCurseOfFenricCh1 — The Curse of Fenric Chapter I
// ============================================================================
const p65cCurseOfFenricCh1 = defineOp({
  op: 'p65cCurseOfFenricCh1',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const alive = ctx.seats.filter((s) => !s.isEliminated)
    const state = resume.state ?? { seatIdx: 0, chosenIds: [] }
    if (resume.state) {
      const val = resume.answer?.value
      if (typeof val === 'string' && val !== '__none__') state.chosenIds.push(val)
      state.seatIdx += 1
    }
    while (state.seatIdx < alive.length) {
      const seat = alive[state.seatIdx]
      const creatures = (seat.battlefieldCards ?? []).filter((c) => {
        const chars = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(c, chars)) return false
        return isLegalTarget(ctx.seats, ctx.turnState, { cardId: c.id, requirePermanent: true, requireCreature: true },
          ctx.stackObject.controllerSeatId, ctx.stackObject.cardSnapshot, 'ability')
      })
      if (creatures.length === 0) {
        state.seatIdx += 1
        continue
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: `The Curse of Fenric I: destroy up to one creature ${seat.name ?? `Player ${seat.id}`} controls.`,
          options: [
            ...creatures.map((c) => ({ value: c.id, label: c.name })),
            { value: '__none__', label: 'Choose none' },
          ],
        },
        state,
      }
    }
    const mutantDef = {
      name: 'Mutant',
      typeLine: 'Token Creature — Mutant',
      power: '3',
      toughness: '3',
      colors: ['G'],
      keywords: ['Deathtouch'],
      oracleText: 'Deathtouch',
    }
    for (const cid of state.chosenIds) {
      const found = findBattlefieldCard(ctx.seats, cid)
      if (!found) continue
      const ownerId = found.seat.id
      const destroyed = destroyPermanentForRules(ctx.seats, ctx.turnState, cid, ctx.events)
      if (destroyed) {
        createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
          tokenName: 'Mutant',
          count: 1,
          targetSeatId: ownerId,
          tokenDefinition: mutantDef,
        }, ctx.events, () => ({ baseCount: 1, count: 1 }))
      }
    }
    return undefined
  },
  describe: () => 'for each player destroy up to one creature and give its controller a 3/3 Mutant with deathtouch',
})

// ---------------------------------------------------------------------------
// 7. Endemic Plague (#12): destroy all creatures sharing creature type with sacrificed creature (no regen)
// ---------------------------------------------------------------------------
const p65dEndemicPlague = defineOp({
  op: 'p65dEndemicPlague',
  fields: {},
  execute(ctx) {
    const paidEntry = (ctx.stackObject?.paidCosts ?? []).find((e) => e?.kind === 'sacrifice' && Array.isArray(e.cards) && e.cards.length > 0)
    const sacCard = paidEntry?.cards?.[0]
    if (!sacCard) return undefined
    const lki = (ctx.turnState?.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === sacCard.id)
    const sacBase = lki?.card ?? sacCard
    const sacCh = (typeof sacCard.type_line === 'string' || sacCard.allCreatureTypes === true || Array.isArray(sacCard.keywords))
      ? {
        typeLine: sacCard.type_line ?? lki?.characteristics?.typeLine,
        keywords: sacCard.keywords ?? lki?.characteristics?.keywords,
        allCreatureTypes: sacCard.allCreatureTypes === true || lki?.characteristics?.allCreatureTypes === true,
        creatureTypesReplaced: sacCard.creatureTypesReplaced === true || lki?.characteristics?.creatureTypesReplaced === true,
      }
      : (lki?.characteristics ?? deriveCardCharacteristics(sacBase, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))
    const toDestroy = []
    for (const seat of ctx.seats ?? []) {
      if (!seat || seat.isEliminated) continue
      for (const perm of [...(seat.battlefieldCards ?? [])]) {
        const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(perm, ch)) continue
        if (cardsShareCreatureType(perm, ch, sacBase, sacCh)) {
          toDestroy.push(perm.id)
        }
      }
    }
    for (const cardId of toDestroy) {
      const live = findBattlefieldCard(ctx.seats, cardId)
      if (!live) continue
      destroyCreatureForRules(ctx.seats, ctx.turnState, live, { cantBeRegenerated: true }, ctx.events)
    }
    return undefined
  },
  describe: () => 'destroy all creatures sharing a creature type with the sacrificed creature (no regen)',
})

// ---------------------------------------------------------------------------
// 11. Hint of Insanity (#17): reveal hand, discard all nonland cards sharing name with another card in hand
// ---------------------------------------------------------------------------
const p65dHintOfInsanity = defineOp({
  op: 'p65dHintOfInsanity',
  fields: { targetPlayer: PLAYER_REF },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.targetPlayer)
    if (!target) return undefined
    const hand = [...(target.handCards ?? [])]
    notePublicReveals(ctx.turnState, target.id, hand)
    ctx.events.push({ type: 'hand-revealed', seatId: target.id, cardIds: hand.map((c) => c.id) })
    const counts = new Map()
    for (const c of hand) {
      const k = String(c.name ?? '').trim().toLowerCase()
      if (k) counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    const toDiscard = hand.filter((c) => {
      if (isLandTypeLine(c.type_line)) return false
      const k = String(c.name ?? '').trim().toLowerCase()
      return k && (counts.get(k) ?? 0) >= 2
    })
    for (const c of toDiscard) {
      discardOne(ctx, target, c.id)
    }
    return undefined
  },
  describe: () => 'target player reveals hand and discards all duplicate-named nonland cards',
})

// ---------------------------------------------------------------------------
// 37. Inniaz, the Gale Force (#55): each player gains control of a nonland permanent of your choice from player to their right
// ---------------------------------------------------------------------------
const p65dInniazRotate = defineOp({
  op: 'p65dInniazRotate',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const ordered = seatsInTurnOrder(ctx, controllerSeatId)
    if (ordered.length < 2) return undefined
    const st = resume.state ? structuredClone(resume.state) : {
      seatIds: ordered.map((s) => s.id),
      idx: 0,
      transfers: [],
    }
    if (resume.state) {
      const val = resume.answer?.value
      const recipientSeatId = st.seatIds[st.idx]
      const rightSeatId = st.seatIds[(st.idx - 1 + st.seatIds.length) % st.seatIds.length]
      if (typeof val === 'string') {
        st.transfers.push({ cardId: val, fromSeatId: rightSeatId, toSeatId: recipientSeatId })
      }
      st.idx += 1
    }
    while (st.idx < st.seatIds.length) {
      const recipientSeatId = st.seatIds[st.idx]
      const rightSeatId = st.seatIds[(st.idx - 1 + st.seatIds.length) % st.seatIds.length]
      const rightSeat = ctx.seats.find((s) => s.id === rightSeatId && !s.isEliminated)
      const recipientSeat = ctx.seats.find((s) => s.id === recipientSeatId && !s.isEliminated)
      const nonlands = (rightSeat?.battlefieldCards ?? []).filter((p) => {
        const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return !isLandTypeLine(ch?.typeLine ?? p.type_line)
      })
      if (nonlands.length === 0) {
        st.idx += 1
        continue
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: `Choose a nonland permanent controlled by ${rightSeat.name ?? `Player ${rightSeat.id}`} for ${recipientSeat?.name ?? `Player ${recipientSeatId}`} to gain control of.`,
          options: nonlands.map((p) => ({ value: p.id, label: p.name })),
        },
        state: st,
      }
    }
    const resolvedTransfers = st.transfers.map((t) => {
      const found = findBattlefieldCard(ctx.seats, t.cardId)
      const toSeat = ctx.seats.find((s) => s.id === t.toSeatId && !s.isEliminated)
      return found && toSeat ? { card: found.card, fromSeat: found.seat, toSeat } : null
    }).filter(Boolean)
    for (const { card, fromSeat, toSeat } of resolvedTransfers) {
      if (fromSeat.id === toSeat.id) continue
      noteLastingControl(card, fromSeat.id, toSeat.id)
      movePermanentControl(fromSeat, toSeat, card)
      ctx.events.push({ type: 'control-changed', cardId: card.id, fromSeatId: fromSeat.id, toSeatId: toSeat.id })
    }
    return undefined
  },
  describe: () => 'each player gains control of a chosen nonland permanent from the player to their right',
})

// ---------------------------------------------------------------------------
// 45. Tectonic Hellion (#71): each player who controls the most lands sacrifices two lands
// ---------------------------------------------------------------------------
const p65dTectonicHellion = defineOp({
  op: 'p65dTectonicHellion',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const ordered = seatsInTurnOrder(ctx, ctx.stackObject.controllerSeatId)
    const st = resume.state ? structuredClone(resume.state) : (() => {
      const counts = ordered.map((s) => ({
        seatId: s.id,
        lands: (s.battlefieldCards ?? []).filter((p) => {
          const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          return isLandTypeLine(ch?.typeLine ?? p.type_line)
        }).length,
      }))
      const maxLands = Math.max(0, ...counts.map((c) => c.lands))
      return {
        seatIds: maxLands > 0 ? counts.filter((c) => c.lands === maxLands).map((c) => c.seatId) : [],
        idx: 0,
      }
    })()
    if (resume.state) {
      const sid = st.seatIds[st.idx]
      const chosenIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
      for (const cid of chosenIds) {
        const found = findBattlefieldCard(ctx.seats, cid)
        if (found && found.seat.id === sid && canPermanentBeSacrificed(found.card, ctx.seats, ctx.turnState)) {
          const res = sacrificePermanentForRules(ctx.seats, ctx.turnState, found.card.id)
          if (res?.event) ctx.events.push(res.event)
        }
      }
      st.idx += 1
    }
    while (st.idx < st.seatIds.length) {
      const sid = st.seatIds[st.idx]
      const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
      const sacLands = (seat?.battlefieldCards ?? []).filter((p) => {
        if (!canPermanentBeSacrificed(p, ctx.seats, ctx.turnState)) return false
        const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return isLandTypeLine(ch?.typeLine ?? p.type_line)
      })
      if (sacLands.length === 0) {
        st.idx += 1
        continue
      }
      const need = Math.min(2, sacLands.length)
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: sid,
          prompt: `Sacrifice ${need} land${need === 1 ? '' : 's'} for Tectonic Hellion.`,
          min: need,
          max: need,
          options: sacLands.map((l) => ({ id: l.id, name: l.name, seatId: sid })),
        },
        state: st,
      }
    }
    return undefined
  },
  describe: () => 'each player who controls the most lands sacrifices two lands',
})

export const LAYERS_PT_AND_ROTATION_OPS = [
  p64eWyllsReversal,
  p64fCruelEntertainment,
  p65aChromaticArmorActivate,
  p65aStarlightSpectacular,
  p65bChaoticTransformation,
  p65bDoranPump,
  p65bRadagastLook,
  p65cCurseOfFenricCh1,
  p65dEndemicPlague,
  p65dHintOfInsanity,
  p65dInniazRotate,
  p65dTectonicHellion,
]
