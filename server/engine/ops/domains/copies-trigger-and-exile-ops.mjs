// Comprehensive Rules domain effect operations: copies-permanent-spell.

import {
  getCardActivatedAbilityDefinition,
  getCardLandRulesDefinitions,
  getCardRuleDefinition,
  getCardRuleStatics,
  getCardTriggers,
} from '../../../card-rules.mjs'
import {
  addCopyLayer,
  applyCopyExceptions,
  getSculptingSteelOriginalCharacteristics,
  SCULPTING_STEEL_COPY_FIELDS,
} from '../../../card-rules/card-copy.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { canAuraEnchantCreature, copyCreatureTokenForRules, createCardCopyTokenForRules } from '../../../rules-permanents.mjs'
import { copySpellForRules, copyStackObjectForRules, replaceStackTargetReference } from '../../../rules-stack/rules-stack-copies.mjs'
import { getRuntimeArray, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { adjustPermanentCounter, getCounterAmount, getPermanentCounterTypes } from '../../../rules-state/rules-counters.mjs'
import { replaceTokenCreation } from '../../../rules-state/rules-tokens.mjs'
import { isLegalTarget } from '../../../rules-targeting.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { upFaceValues } from '../../copy-exceptions.mjs'
import { wasCardPutIntoGraveyardThisTurn } from '../../domains/layers-and-text.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, liveSourceEntry } from '../../refs.mjs'
import { boolean, json, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { attackTargetOptions, COMBAT_STEPS, recordChosenAttack } from '../tokens.mjs'
import { getStackObjectByIdOrLki } from './op-context-helpers.mjs'
import { applyExtraExceptionsToToken, findCardAnywhere } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// ============================================================================
// 11. p65cEnterAsGraveyardCopy — The Fourteenth Doctor & The Mimeoplasm
// ============================================================================
function applyGraveyardCardCopyToPermanent(ctx, host, seat, templateCard, { hasteUeot = false, plusOneCounters = 0, onStack = false } = {}) {
  const up = upFaceValues(templateCard)
  const rule = getCardRuleDefinition(templateCard)
  const statics = getCardRuleStatics(templateCard)
  const activated = getCardActivatedAbilityDefinition(templateCard, ctx.seats, { includeSuppressed: true })?.activatedAbilities ?? []
  const land = getCardLandRulesDefinitions(templateCard)
  const triggers = getCardTriggers(templateCard)
  addCopyLayer(host, undefined, () => {
    if (host.sculptingSteelCopied !== true || !host.sculptingSteelOriginalCharacteristics) {
      host.sculptingSteelOriginalCharacteristics = getSculptingSteelOriginalCharacteristics(host)
      host.becameCopyOriginalTriggers = Object.hasOwn(host, 'copiedTriggeredAbilities')
        ? structuredClone(host.copiedTriggeredAbilities) : null
    }
    for (const field of SCULPTING_STEEL_COPY_FIELDS) {
      if (Object.hasOwn(up, field)) host[field] = structuredClone(up[field])
      else delete host[field]
    }
    host.copiedActivatedAbilities = structuredClone(activated)
    if (rule) host.copiedCardRuleDefinition = structuredClone(rule)
    else delete host.copiedCardRuleDefinition
    host.copiedCardRuleStatics = statics
    if (Array.isArray(land) && land.some(Boolean)) host.copiedCardLandRulesDefinitions = land
    else delete host.copiedCardLandRulesDefinitions
    const granted = (host.copiedTriggeredAbilities ?? []).filter((t) => t.granted === true)
    const combined = [...granted, ...triggers].map((t) => structuredClone(t))
    if (combined.length > 0) host.copiedTriggeredAbilities = combined
    else delete host.copiedTriggeredAbilities
    host.sculptingSteelCopied = true
  })
  if (onStack) {
    if (hasteUeot) ctx.stackObject.castWithHaste = true
    if (plusOneCounters > 0) {
      ctx.stackObject.entryPlusOneCounters = (Number.isSafeInteger(ctx.stackObject.entryPlusOneCounters) ? ctx.stackObject.entryPlusOneCounters : 0) + plusOneCounters
    }
  } else {
    if (hasteUeot) {
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({
        id: randomUUID(),
        targetCardId: host.id,
        duration: 'untilEndOfTurn',
        layer: 'ability',
        operation: { type: 'addKeyword', keyword: 'Haste' },
        timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    }
    if (plusOneCounters > 0) {
      adjustPermanentCounter(host, '+1/+1', plusOneCounters)
      ctx.events.push({ type: 'counter-added', cardId: host.id, seatId: seat.id, counterType: '+1/+1', amount: plusOneCounters })
    }
  }
  ctx.events.push({ type: 'permanent-copied', cardId: host.id, targetCardId: templateCard.id, seatId: seat.id, cardName: host.name })
}

// ============================================================================
// 16. p65cMirrorStyleMaster — Mirror-Style Master: for each attacking modified
//     creature you control, create a tapped and attacking token copy, exile at EOC
// ============================================================================
export function isCreatureModified(seats, card, controllerSeatId) {
  if (getPermanentCounterTypes(card).some((k) => getCounterAmount(card, k) > 0)) return true
  const allPerms = seats.flatMap((s) => (s.battlefieldCards ?? []).map((p) => ({ p, seatId: s.id })))
  return allPerms.some(({ p, seatId }) =>
    p.attachedToCardId === card.id
    && (/\bEquipment\b/i.test(p.type_line ?? '') || (/\bAura\b/i.test(p.type_line ?? '') && seatId === controllerSeatId)))
}

// Gather legal single-target candidates for `original` matching `scope`.
function legalCandidatesForSingleTargetCopy(ctx, original, copierSeatId, scope) {
  const targets = original.targets ?? []
  if (targets.length === 0) return []
  const template = targets[0]
  const oldCardId = typeof template.cardId === 'string' ? template.cardId : null
  const oldSeatId = Number.isSafeInteger(template.seatId) ? template.seatId : null
  const originalCardSeatId = oldCardId ? findBattlefieldCard(ctx.seats, oldCardId)?.seat.id : null
  const results = []
  const sourceKind = original.kind === 'spell' ? 'spell' : 'ability'

  const checkCard = (card, seat) => {
    if (card.id === oldCardId) return false
    const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    const creature = isCreature(card, chars)
    const front = String(chars?.typeLine ?? card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
    const isLand = /\bLand\b/i.test(front)
    if (scope === 'creaturesYouControl' && (!creature || seat.id !== ctx.stackObject.controllerSeatId)) return false
    if (scope === 'otherCreaturesYouControl' && (!creature || seat.id !== ctx.stackObject.controllerSeatId || card.id === ctx.stackObject.sourceCardId)) return false
    if (scope === 'creaturesCasterControls' && (!creature || seat.id !== copierSeatId)) return false
    if (scope === 'otherCreatures' && (!creature || card.id === ctx.stackObject.sourceCardId)) return false
    if (scope === 'golems' && !(/\bGolem\b/i.test(chars?.typeLine ?? card.type_line ?? '') || chars?.allCreatureTypes === true)) return false
    if (scope === 'otherOpponentNonlandPermanents') {
      if (isLand || seat.id === ctx.stackObject.controllerSeatId || seat.id === originalCardSeatId) return false
    }
    const cand = { ...template, cardId: card.id }
    delete cand.seatId
    if (!isLegalTarget(ctx.seats, ctx.turnState, cand, copierSeatId, original.cardSnapshot, sourceKind)) return false
    return true
  }

  for (const seat of ctx.seats) {
    if (seat.isEliminated) continue
    for (const card of seat.battlefieldCards ?? []) {
      if (checkCard(card, seat)) {
        results.push({ kind: 'card', cardId: card.id, seatId: seat.id, label: card.name })
      }
    }
  }

  if (scope === 'permanentsOrPlayers') {
    for (const seat of ctx.seats) {
      if (seat.isEliminated || seat.id === oldSeatId) continue
      const cand = { ...template, seatId: seat.id }
      delete cand.cardId
      if (isLegalTarget(ctx.seats, ctx.turnState, cand, copierSeatId, original.cardSnapshot, sourceKind)) {
        results.push({ kind: 'seat', seatId: seat.id, label: seat.name ?? `Player ${seat.id}` })
      }
    }
  }
  return results
}

function pushRetargetedCopy(ctx, original, copierSeatId, oldTarget, newTarget) {
  if (original.kind === 'spell' && original.cardSnapshot?.cantBeCopied === true) return null
  const stack = getRuntimeArray(ctx.turnState, 'stack')
  const copy = structuredClone(original)
  copy.id = randomUUID()
  copy.controllerSeatId = copierSeatId
  copy.ownerSeatId = original.permanentType ? copierSeatId : (original.ownerSeatId ?? copierSeatId)
  copy.label = `${original.label ?? original.cardSnapshot?.name ?? 'Stack object'} copy`
  if (copy.kind === 'spell') {
    copy.spellCopy = true
    if (copy.permanentType && copy.cardSnapshot) {
      copy.cardSnapshot.id = randomUUID()
      copy.cardSnapshot.ownerSeatId = copierSeatId
      copy.cardSnapshot.isToken = true
    }
  } else {
    copy.abilityCopy = true
  }
  delete copy.copyTargetSelectionPending
  delete copy.copyTargetIndex
  delete copy.effectContinuation
  copy.instructions = (copy.instructions ?? []).map(({ effectContinuation: _ec, ...rest }) => rest)
  retargetClonedStackObject(ctx.seats, copy, oldTarget, newTarget)
  stack.push(copy)
  if (copy.kind === 'spell') {
    ctx.events.push({
      type: 'spell-copied',
      seatId: copierSeatId,
      sourceCardId: copy.sourceCardId,
      stackObjectId: copy.id,
      cardName: copy.cardSnapshot?.name ?? 'Spell Copy',
      targetCardIds: (copy.targets ?? []).flatMap((t) => (typeof t.cardId === 'string' ? [t.cardId] : [])),
      spellType: copy.cardSnapshot?.type_line ?? '',
      spellColors: copy.cardSnapshot?.colors ?? [],
    })
  }
  return copy
}

// Helper: retarget a cloned single-target stack object to a new cardId or seatId.
function retargetClonedStackObject(seats, copy, oldTarget, newTarget) {
  const oldCardId = typeof oldTarget?.cardId === 'string' ? oldTarget.cardId : null
  const oldSeatId = Number.isSafeInteger(oldTarget?.seatId) ? oldTarget.seatId : null
  const newCardId = typeof newTarget?.cardId === 'string' ? newTarget.cardId : null
  const newSeatId = Number.isSafeInteger(newTarget?.seatId) ? newTarget.seatId : null
  const newExits = newCardId ? (findBattlefieldCard(seats, newCardId)?.card.battlefieldExits ?? 0) : 0

  copy.targets = (copy.targets ?? []).map((t) => {
    const next = { ...t }
    delete next.cardId
    delete next.seatId
    delete next.targetBattlefieldExits
    if (newCardId) {
      next.cardId = newCardId
      next.targetBattlefieldExits = newExits
    } else if (newSeatId !== null) {
      next.seatId = newSeatId
    }
    return next
  })

  if (copy.targetExitCounts) {
    if (newCardId) copy.targetExitCounts = { [newCardId]: newExits }
    else delete copy.targetExitCounts
  }

  if (oldCardId && newCardId) {
    replaceStackTargetReference(copy.instructions, 'targetCardId', oldCardId, newCardId)
    replaceStackTargetReference(copy.instructions, 'card', oldCardId, newCardId)
    if (copy.targetCardId === oldCardId) copy.targetCardId = newCardId
  } else if (oldSeatId !== null && newSeatId !== null) {
    replaceStackTargetReference(copy.instructions, 'targetSeatId', oldSeatId, newSeatId)
    if (copy.targetSeatId === oldSeatId) copy.targetSeatId = newSeatId
  } else if (oldCardId && newSeatId !== null) {
    // Switching from card target to player target (e.g. Radiate on Lightning Bolt)
    const swapCardToSeat = (val) => {
      if (Array.isArray(val)) return val.map(swapCardToSeat)
      if (!val || typeof val !== 'object') return val
      const out = { ...val }
      if (out.targetCardId === oldCardId) {
        delete out.targetCardId
        out.targetSeatId = newSeatId
      }
      for (const [k, v] of Object.entries(out)) {
        if (v && typeof v === 'object') out[k] = swapCardToSeat(v)
      }
      return out
    }
    copy.instructions = swapCardToSeat(copy.instructions ?? [])
    delete copy.targetCardId
    copy.targetSeatId = newSeatId
  } else if (oldSeatId !== null && newCardId) {
    // Switching from player target to card target
    const swapSeatToCard = (val) => {
      if (Array.isArray(val)) return val.map(swapSeatToCard)
      if (!val || typeof val !== 'object') return val
      const out = { ...val }
      if (out.targetSeatId === oldSeatId) {
        delete out.targetSeatId
        out.targetCardId = newCardId
      }
      for (const [k, v] of Object.entries(out)) {
        if (v && typeof v === 'object') out[k] = swapSeatToCard(v)
      }
      return out
    }
    copy.instructions = swapSeatToCard(copy.instructions ?? [])
    delete copy.targetSeatId
    copy.targetCardId = newCardId
  }
}

// ============================================================================
// 1. p65cCopyForTargets — Unified Single-Target Multi-Copy Family (10 cards):
//    Agrus Kos, Exterminator Magmarch, Feather Radiant Arbiter, Ivy,
//    Radiant Performer, Radiate, Beamsplitter Mage, Mirrorwing Dragon,
//    Precursor Golem, Zada Hedron Grinder
// ============================================================================
const p65cCopyForTargets = defineOp({
  op: 'p65cCopyForTargets',
  decides: true,
  fields: {
    mode: literal('allOther', 'chooseOne', 'chooseAnyPayEach', 'retargetToSource'),
    scope: optional(literal(
      'creaturesYouControl',
      'otherCreaturesYouControl',
      'creaturesCasterControls',
      'otherCreatures',
      'golems',
      'otherOpponentNonlandPermanents',
      'permanentsOrPlayers',
    )),
    stackObjectId: optional(string({ maxLength: 64 })),
    copier: optional(literal('you', 'eventController')),
    costPerTarget: optional(json({ maxLength: 200 })),
    optional: optional(boolean()),
  },
  execute(ctx, step, resume = {}) {
    const targetStackId = resume.state?.targetStackId
      ?? step.stackObjectId
      ?? ctx.stackObject?.eventStackObjectId
      ?? ctx.stackObject?.triggerEventStackObjectId
    const original = getStackObjectByIdOrLki(ctx.turnState, targetStackId)
    if (!original || !Array.isArray(original.targets) || original.targets.length === 0) return undefined
    const oldTarget = original.targets[0]
    const copierSeatId = step.copier === 'eventController'
      ? (original.controllerSeatId ?? ctx.stackObject.controllerSeatId)
      : ctx.stackObject.controllerSeatId

    if (step.mode === 'retargetToSource') {
      const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
      if (!source) return undefined
      const cand = { ...oldTarget, cardId: source.card.id }
      delete cand.seatId
      if (!isLegalTarget(ctx.seats, ctx.turnState, cand, copierSeatId, original.cardSnapshot, original.kind === 'spell' ? 'spell' : 'ability')) {
        return undefined
      }
      if (!resume.state && step.optional !== false) {
        return {
          decision: {
            type: 'yesNo',
            chooserSeatId: ctx.stackObject.controllerSeatId,
            prompt: `Copy ${original.cardSnapshot?.name ?? 'that spell'} targeting ${source.card.name}?`,
            yesLabel: 'Copy',
            noLabel: 'Decline',
          },
          state: { targetStackId },
        }
      }
      if (resume.state && resume.answer?.value !== 'yes') return undefined
      pushRetargetedCopy(ctx, original, copierSeatId, oldTarget, { cardId: source.card.id })
      return undefined
    }

    const candidates = legalCandidatesForSingleTargetCopy(ctx, original, copierSeatId, step.scope ?? 'creaturesYouControl')
    if (candidates.length === 0) return undefined

    if (step.mode === 'allOther') {
      for (const c of candidates) {
        pushRetargetedCopy(ctx, original, copierSeatId, oldTarget, c.kind === 'card' ? { cardId: c.cardId } : { seatId: c.seatId })
      }
      return undefined
    }

    if (step.mode === 'chooseOne') {
      if (!resume.state) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: ctx.stackObject.controllerSeatId,
            prompt: `Choose a target for the copy of ${original.cardSnapshot?.name ?? 'that spell'}.`,
            options: candidates.map((c) => ({
              value: c.kind === 'card' ? `card:${c.cardId}` : `seat:${c.seatId}`,
              label: c.label,
            })),
          },
          state: { targetStackId },
        }
      }
      const val = resume.answer?.value
      if (typeof val !== 'string') return undefined
      if (val.startsWith('card:')) {
        const cardId = val.slice(5)
        if (candidates.some((c) => c.cardId === cardId)) {
          pushRetargetedCopy(ctx, original, copierSeatId, oldTarget, { cardId })
        }
      }
      return undefined
    }

    // mode === 'chooseAnyPayEach' (Feather, Radiant Arbiter)
    const state = resume.state ?? { targetStackId, chosenIds: [], phase: 'pick' }
    if (resume.state) {
      if (state.phase === 'pick') {
        const picked = resume.answer?.value
        if (picked === '__done__') {
          if (state.chosenIds.length === 0) return undefined
          const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
          const unit = step.costPerTarget ?? { generic: 2 }
          const totalCost = {}
          for (const [k, v] of Object.entries(unit)) totalCost[k] = v * state.chosenIds.length
          const payment = seat ? getManaPayment(seat, totalCost, undefined, false, false, ctx.seats) : null
          if (!payment) return undefined
          spendManaPayment(seat, payment)
          for (const cid of state.chosenIds) {
            pushRetargetedCopy(ctx, original, copierSeatId, oldTarget, { cardId: cid })
          }
          return undefined
        }
        if (typeof picked === 'string' && picked.startsWith('card:')) {
          const cid = picked.slice(5)
          if (!state.chosenIds.includes(cid)) state.chosenIds.push(cid)
        }
      }
    }
    const remaining = candidates.filter((c) => c.kind === 'card' && !state.chosenIds.includes(c.cardId))
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const unit = step.costPerTarget ?? { generic: 2 }
    const nextTotal = {}
    for (const [k, v] of Object.entries(unit)) nextTotal[k] = v * (state.chosenIds.length + 1)
    const canAffordOneMore = Boolean(seat && getManaPayment(seat, nextTotal, undefined, false, false, ctx.seats))
    if (remaining.length === 0 || !canAffordOneMore) {
      if (state.chosenIds.length === 0) return undefined
      const finalCost = {}
      for (const [k, v] of Object.entries(unit)) finalCost[k] = v * state.chosenIds.length
      const payment = seat ? getManaPayment(seat, finalCost, undefined, false, false, ctx.seats) : null
      if (!payment) return undefined
      spendManaPayment(seat, payment)
      for (const cid of state.chosenIds) {
        pushRetargetedCopy(ctx, original, copierSeatId, oldTarget, { cardId: cid })
      }
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: ctx.stackObject.controllerSeatId,
        prompt: `Choose another creature to copy ${original.cardSnapshot?.name ?? 'that spell'} for (${state.chosenIds.length} chosen, pay {2} each).`,
        options: [
          ...remaining.map((c) => ({ value: `card:${c.cardId}`, label: c.label })),
          { value: '__done__', label: state.chosenIds.length > 0 ? `Pay and copy (${state.chosenIds.length})` : 'Decline' },
        ],
      },
      state,
    }
  },
  describe: () => 'copy a spell or ability for other legal targets',
})

const p65cEnterAsGraveyardCopy = defineOp({
  op: 'p65cEnterAsGraveyardCopy',
  decides: true,
  fields: { mode: literal('fourteenthDoctor', 'mimeoplasm') },
  execute(ctx, step, resume = {}) {
    const found = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const seat = found?.seat ?? ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const host = found?.card ?? ctx.stackObject.cardSnapshot
    if (!seat || !host) return undefined
    const onStack = !found

    if (step.mode === 'fourteenthDoctor') {
      const candidates = (seat.graveyardCards ?? []).filter((c) =>
        /\bDoctor\b/i.test(c.type_line ?? '')
        && wasCardPutIntoGraveyardThisTurn(ctx.turnState, c.id, 'library'))
      if (candidates.length === 0) return undefined
      if (!resume.state) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: 'You may have The Fourteenth Doctor enter as a copy of a Doctor card put into your graveyard from your library this turn.',
            options: [
              ...candidates.map((c) => ({ value: c.id, label: c.name })),
              { value: '__decline__', label: 'Decline' },
            ],
          },
          state: { mode: 'fourteenthDoctor' },
        }
      }
      const val = resume.answer?.value
      if (!val || val === '__decline__') return undefined
      const picked = candidates.find((c) => c.id === val)
      if (picked) applyGraveyardCardCopyToPermanent(ctx, host, seat, picked, { hasteUeot: true, onStack })
      return undefined
    }

    // mode === 'mimeoplasm'
    const allGyCreatures = ctx.seats.flatMap((s) =>
      (s.graveyardCards ?? [])
        .filter((c) => /\bCreature\b/i.test(String(c.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]))
        .map((c) => ({ card: c, ownerSeat: s })))
    const state = resume.state ?? { phase: 'first' }
    if (!resume.state) {
      if (allGyCreatures.length < 2) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: 'The Mimeoplasm: exile two creature cards from graveyards — choose the card to copy (or decline).',
          options: [
            ...allGyCreatures.map(({ card }) => ({ value: card.id, label: `${card.name} (${card.power ?? 0}/${card.toughness ?? 0})` })),
            { value: '__decline__', label: 'Decline' },
          ],
        },
        state: { phase: 'first' },
      }
    }
    if (state.phase === 'first') {
      const copyId = resume.answer?.value
      if (!copyId || copyId === '__decline__') return undefined
      const remaining = allGyCreatures.filter(({ card }) => card.id !== copyId)
      if (remaining.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: 'The Mimeoplasm: choose the second creature card to exile for +1/+1 counters.',
          options: remaining.map(({ card }) => ({ value: card.id, label: `${card.name} (power ${card.power ?? 0})` })),
        },
        state: { phase: 'second', copyId },
      }
    }
    if (state.phase === 'second') {
      const counterId = resume.answer?.value
      const copyEntry = allGyCreatures.find(({ card }) => card.id === state.copyId)
      const counterEntry = allGyCreatures.find(({ card }) => card.id === counterId)
      if (!copyEntry || !counterEntry || copyEntry.card.id === counterEntry.card.id) return undefined
      const counterPower = Math.max(0, Number(counterEntry.card.power) || 0)
      for (const entry of [copyEntry, counterEntry]) {
        entry.card.ownerSeatId ??= entry.ownerSeat.id
        linkExiledCard(entry.card, ctx.stackObject)
        moveCardToExile(ctx.seats, {
          id: entry.card.id, sourceZone: 'graveyard', sourceSeatId: entry.ownerSeat.id, targetSeatId: entry.card.ownerSeatId,
        })
        ctx.events.push({ type: 'card-exiled', seatId: entry.ownerSeat.id, cardId: entry.card.id, cardName: entry.card.name })
      }
      applyGraveyardCardCopyToPermanent(ctx, host, seat, copyEntry.card, { plusOneCounters: counterPower, onStack })
    }
    return undefined
  },
  describe: () => 'enter as a copy of a creature card in a graveyard',
})

// ============================================================================
// 5. p65cHiveMindCopy — Hive Mind: each other player copies that spell
// ============================================================================
const p65cHiveMindCopy = defineOp({
  op: 'p65cHiveMindCopy',
  fields: { stackObjectId: optional(string({ maxLength: 64 })) },
  execute(ctx, step) {
    const targetId = step.stackObjectId ?? ctx.stackObject?.eventStackObjectId
    const original = getStackObjectByIdOrLki(ctx.turnState, targetId)
    if (!original || original.kind !== 'spell') return undefined
    const casterSeatId = original.controllerSeatId
    const alive = ctx.seats.filter((s) => !s.isEliminated)
    const activeIdx = Math.max(0, alive.findIndex((s) => s.id === ctx.turnState.activeSeatId))
    const ordered = [...alive.slice(activeIdx), ...alive.slice(0, activeIdx)]
    for (const seat of ordered) {
      if (seat.id === casterSeatId) continue
      copyStackObjectForRules(ctx.seats, ctx.turnState, { ...ctx.stackObject, controllerSeatId: seat.id }, {
        sourceStackObjectSnapshot: structuredClone(original),
        mayChooseNewTargets: true,
      }, ctx.events)
    }
    return undefined
  },
  describe: () => 'each other player copies the spell',
})

const p65cMirrorStyleMaster = defineOp({
  op: 'p65cMirrorStyleMaster',
  fields: {},
  execute(ctx) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const attackingSnapshot = [...(ctx.turnState.attackers ?? [])]
    const createdIds = []
    for (const entry of attackingSnapshot) {
      const found = findBattlefieldCard(ctx.seats, entry.cardId)
      if (!found || found.seat.id !== controllerSeatId) continue
      if (!isCreatureModified(ctx.seats, found.card, controllerSeatId)) continue
      const copies = replaceTokenCreation(ctx.seats, ctx.turnState, ctx.stackObject,
        { seatId: controllerSeatId, amount: 1, typeLine: found.card.type_line }, ctx.events)
      for (let i = 0; i < copies; i += 1) {
        const token = copyCreatureTokenForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
          targetCardId: found.card.id,
          targetController: 'controller',
        }, ctx.events)
        if (!token || typeof token !== 'object') break
        token.rotation = 90
        if (COMBAT_STEPS.has(ctx.turnState.step)) {
          getRuntimeArray(ctx.turnState, 'attackers').push({
            cardId: token.id,
            defenderSeatId: entry.defenderSeatId,
            ...(entry.defenderPlaneswalkerId ? { defenderPlaneswalkerId: entry.defenderPlaneswalkerId } : {}),
            ...(entry.defenderBattleId ? { defenderBattleId: entry.defenderBattleId } : {}),
          })
        }
        createdIds.push(token.id)
      }
    }
    if (createdIds.length > 0) {
      ctx.turnState.delayedTriggers ??= []
      ctx.turnState.delayedTriggers.push({
        id: randomUUID(),
        controllerSeatId,
        sourceCardId: ctx.stackObject.sourceCardId,
        sourceName: 'Mirror-Style Master',
        label: 'Exile the token copies at end of combat.',
        when: { events: ['end-of-combat-step'] },
        bindings: {},
        program: createdIds.map((cid) => ({ op: 'exilePermanent', objects: { card: cid } })),
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
      })
    }
    return undefined
  },
  describe: () => 'create tapped and attacking token copies of attacking modified creatures, exiled at end of combat',
})

// ============================================================================
// 24. p65cOcelotPrideCopies — Ocelot Pride: snapshot tokens you control that
//     entered this turn, then create a token copy of each
// ============================================================================
const p65cOcelotPrideCopies = defineOp({
  op: 'p65cOcelotPrideCopies',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller || controller.hasCitysBlessing !== true) return undefined
    const snapshotIds = (controller.battlefieldCards ?? [])
      .filter((c) => c.isToken === true && c.enteredTurnNumber === ctx.turnState.turnNumber)
      .map((c) => c.id)
    for (const tid of snapshotIds) {
      const copies = replaceTokenCreation(ctx.seats, ctx.turnState, ctx.stackObject,
        { seatId: controller.id, amount: 1, typeLine: findBattlefieldCard(ctx.seats, tid)?.card.type_line ?? '' }, ctx.events)
      for (let i = 0; i < copies; i += 1) {
        copyCreatureTokenForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
          targetCardId: tid,
          anyPermanent: true,
          targetController: 'controller',
        }, ctx.events)
      }
    }
    return undefined
  },
  describe: () => 'create a token copy of each token you control that entered this turn',
})

// ============================================================================
// 15. p65cThreeDogCopies — Three Dog, Galaxy News DJ
// ============================================================================
const p65cThreeDogCopies = defineOp({
  op: 'p65cThreeDogCopies',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const threeDog = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!controller || !threeDog) return undefined
    const attachedAuras = (controller.battlefieldCards ?? []).filter((p) =>
      p.attachedToCardId === threeDog.id && /\bAura\b/i.test(p.type_line ?? ''))
    const manaCost = { generic: 2 }
    const payment = getManaPayment(controller, manaCost, undefined, false, false, ctx.seats)
    if (!resume.state) {
      if (attachedAuras.length === 0 || !payment) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Three Dog: pay {2} and sacrifice an Aura attached to Three Dog?',
          options: [
            ...attachedAuras.map((a) => ({ value: a.id, label: `Pay {2} and sacrifice ${a.name}` })),
            { value: '__decline__', label: 'Decline' },
          ],
        },
        state: { waiting: true },
      }
    }
    const chosenId = resume.answer?.value
    if (!chosenId || chosenId === '__decline__') return undefined
    const aura = attachedAuras.find((a) => a.id === chosenId)
    if (!aura || !payment) return undefined
    const auraSnapshot = structuredClone(aura)
    spendManaPayment(controller, payment)
    const sac = sacrificePermanentForRules(ctx.seats, ctx.turnState, aura.id, ctx.events)
    if (!sac) return undefined
    // For each other attacking creature you control, create a token copy of that Aura attached to it
    const attackers = (ctx.turnState.attackers ?? [])
      .map((a) => findBattlefieldCard(ctx.seats, a.cardId))
      .filter((entry) => entry && entry.seat.id === controller.id && entry.card.id !== threeDog.id)
    for (const attacker of attackers) {
      if (!canAuraEnchantCreature(auraSnapshot, attacker, controller.id, ctx.seats, ctx.turnState)) continue
      const copies = replaceTokenCreation(ctx.seats, ctx.turnState, ctx.stackObject,
        { seatId: controller.id, amount: 1, typeLine: auraSnapshot.type_line }, ctx.events)
      for (let i = 0; i < copies; i += 1) {
        const token = createCardCopyTokenForRules(ctx.seats, ctx.turnState, controller, auraSnapshot, {}, ctx.events)
        if (token) {
          token.attachedToCardId = attacker.card.id
          ctx.events.push({ type: 'aura-attached', cardId: token.id, seatId: controller.id, targetCardId: attacker.card.id })
        }
      }
    }
    return undefined
  },
  describe: () => 'pay {2} and sacrifice an Aura attached to source to copy it onto each other attacking creature you control',
})

// ---------------------------------------------------------------------------
// 9. rollAndCreateAttackingCopyLoop (Delina, Wild Mage)
// ---------------------------------------------------------------------------
export const rollAndCreateAttackingCopyLoop = defineOp({
  op: 'rollAndCreateAttackingCopyLoop',
  decides: true,
  fields: {
    targetCard: string({ maxLength: 64 }),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const targetEntry = findBattlefieldCard(ctx.seats, step.targetCard)
    const template = targetEntry?.card ?? findCardAnywhere(ctx, step.targetCard)
    if (!template) return undefined

    let iterations = resume.state?.iterations ?? 0
    if (resume.state?.stage === 'askReroll') {
      if (resume.answer?.value !== 'yes' && resume.answer?.choice !== 'yes' && resume.answer?.accepted !== true) return undefined
    }
    if (resume.state?.stage === 'chooseAttackTarget') {
      if (resume.answer?.value && resume.state.tokenId) {
        recordChosenAttack(ctx, resume.state.tokenId, resume.answer.value)
      }
      if (resume.state.canReroll && iterations < 50) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: 'Delina, Wild Mage: You rolled 15–20! Roll again?',
            options: [
              { value: 'yes', label: 'Roll again' },
              { value: 'no', label: 'Stop' },
            ],
          },
          state: { stage: 'askReroll', iterations },
        }
      }
      return undefined
    }

    if (iterations >= 50) return undefined
    iterations += 1
    const roll = randomInt(1, 21)
    ctx.events.push({ type: 'dice-rolled', seatId: controller.id, sides: 20, result: roll, sourceCardId: ctx.stackObject.sourceCardId })

    const token = createCardCopyTokenForRules(ctx.seats, ctx.turnState, controller, template, {}, ctx.events)
    if (token && typeof token === 'object') {
      applyExtraExceptionsToToken(token, { notLegendary: true })
      token.rotation = 90
      getRuntimeArray(ctx.turnState, 'delayedTriggers').push({
        id: randomUUID(),
        controllerSeatId: controller.id,
        sourceCardId: token.id,
        sourceName: token.name,
        label: 'At end of combat, exile this token.',
        when: { events: ['end-of-combat'] },
        createdTurnNumber: ctx.turnState.turnNumber,
        program: [{ op: 'exilePermanent', objects: { card: token.id } }],
        bindings: {},
      })
      const canReroll = roll >= 15
      if (COMBAT_STEPS.has(ctx.turnState.step)) {
        const opts = attackTargetOptions(ctx, controller.id)
        if (opts.length === 1) {
          recordChosenAttack(ctx, token.id, opts[0].value)
        } else if (opts.length > 1) {
          return {
            decision: {
              type: 'chooseOption',
              chooserSeatId: controller.id,
              prompt: 'Choose a player, planeswalker, or battle for the attacking token copy to attack.',
              options: opts,
            },
            state: { stage: 'chooseAttackTarget', tokenId: token.id, canReroll, iterations },
          }
        }
      }
      if (canReroll && iterations < 50) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: `Delina, Wild Mage: You rolled ${roll} (15–20)! Roll again?`,
            options: [
              { value: 'yes', label: 'Roll again' },
              { value: 'no', label: 'Stop' },
            ],
          },
          state: { stage: 'askReroll', iterations },
        }
      }
    }
    return undefined
  },
  describe: () => 'roll a d20 to create attacking nonlegendary token copies with optional reroll on 15-20',
})

// ---------------------------------------------------------------------------
// 15. transformBecomeCopyFromExile (Olag, Ludevic's Hubris)
// ---------------------------------------------------------------------------
export const transformBecomeCopyFromExile = defineOp({
  op: 'transformBecomeCopyFromExile',
  fields: {
    cardFrom: BINDING_NAME,
    name: string({ maxLength: 100 }),
    exceptions: optional(json({ maxLength: 2000 })),
  },
  execute(ctx, step) {
    const sourceEntry = liveSourceEntry(ctx)
    if (!sourceEntry) return undefined
    const bound = ctx.bindings?.[step.cardFrom]
    const cardId = (Array.isArray(bound) ? bound[0] : bound)?.cardId
    if (typeof cardId !== 'string') return undefined
    const original = ctx.seats.flatMap((s) => s.exileCards ?? []).find((c) => c.id === cardId)
    if (!original) return undefined
    const card = sourceEntry.card
    const up = upFaceValues(original)
    const rule = getCardRuleDefinition(original)
    const statics = getCardRuleStatics(original)
    const activated = getCardActivatedAbilityDefinition(original, ctx.seats, { includeSuppressed: true })?.activatedAbilities ?? []
    const land = getCardLandRulesDefinitions(original)

    if (card.sculptingSteelCopied !== true || !card.sculptingSteelOriginalCharacteristics) {
      card.sculptingSteelOriginalCharacteristics = getSculptingSteelOriginalCharacteristics(card)
      card.becameCopyOriginalTriggers = Object.hasOwn(card, 'copiedTriggeredAbilities')
        ? structuredClone(card.copiedTriggeredAbilities) : null
    }
    for (const field of SCULPTING_STEEL_COPY_FIELDS) {
      if (Object.hasOwn(up, field)) card[field] = structuredClone(up[field])
      else delete card[field]
    }
    card.copiedActivatedAbilities = structuredClone(activated)
    if (rule) card.copiedCardRuleDefinition = structuredClone(rule)
    else delete card.copiedCardRuleDefinition
    card.copiedCardRuleStatics = statics
    if (Array.isArray(land) && land.some(Boolean)) card.copiedCardLandRulesDefinitions = land
    else delete card.copiedCardLandRulesDefinitions
    applyCopyExceptions(card, step.exceptions)
    card.name = step.name
    card.sculptingSteelCopied = true
    ctx.events.push({ type: 'permanent-copied', cardId: card.id, targetCardId: original.id, seatId: sourceEntry.seat.id, cardName: card.name })
    return undefined
  },
  describe: () => 'become a copy of an exiled creature card as it transforms',
})

export const COPIES_TRIGGER_AND_EXILE_OPS = [
  p65cCopyForTargets,
  p65cEnterAsGraveyardCopy,
  p65cHiveMindCopy,
  p65cMirrorStyleMaster,
  p65cOcelotPrideCopies,
  p65cThreeDogCopies,
  rollAndCreateAttackingCopyLoop,
  transformBecomeCopyFromExile,
]
