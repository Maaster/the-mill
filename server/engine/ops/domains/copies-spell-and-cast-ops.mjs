// Comprehensive Rules domain effect operations: copies-permanent-spell.

import { getCardRuleDefinition, getCardSpell } from '../../../card-rules.mjs'
import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { copyCreatureTokenForRules, createCardCopyTokenForRules, createCopyToken } from '../../../rules-permanents.mjs'
import { copyStackObjectForRules } from '../../../rules-stack/rules-stack-copies.mjs'
import { adjustPermanentCounterForRules, getRuntimeArray } from '../../../rules-state.mjs'
import { replaceTokenCreation } from '../../../rules-state/rules-tokens.mjs'
import { inferTargetsFromInstructions } from '../../../rules-targeting.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { applyTokenCopyExceptions } from '../../copy-exceptions.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { newTargetCandidates, replaceTarget } from '../../new-targets.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME } from '../../refs.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  defineAdaptedOp,
  getStackObjectByIdOrLki,
  normalizeP64fAnswer,
  permanentTypeOf,
  readBoundCardIds,
  slotCardId,
  slotVal,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { findCardInAnyZone, lookupCardAcrossZones } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function castCardCopyOntoStack(ctx, caster, card, { free = false, sourceZone = 'exile', garthTemplate = null } = {}) {
  const copySnap = structuredClone(card)
  const permType = garthTemplate?.permanentType ?? permanentTypeOf(copySnap.type_line)
  if (permType) {
    copySnap.id = randomUUID()
    copySnap.ownerSeatId = caster.id
    copySnap.isToken = true
  }
  let instructions = []
  let targets = []
  if (garthTemplate && !permType) {
    targets = structuredClone(garthTemplate.targets ?? [])
    instructions = [{
      type: 'effectProgram',
      label: garthTemplate.oracle_text,
      targets,
      ...(targets[0]?.cardId ? { targetCardId: targets[0].cardId } : {}),
      ...(targets[0]?.seatId ? { targetSeatId: targets[0].seatId } : {}),
      program: structuredClone(garthTemplate.program ?? []),
    }]
  } else if (!permType) {
    const spellDef = getCardSpell(copySnap)
    instructions = structuredClone(spellDef?.effect ?? spellDef?.instructions ?? [])
    targets = inferTargetsFromInstructions(instructions)
  }
  const manaCost = garthTemplate?.manaCostObj
    ?? getCardSpell(copySnap)?.manaCost
    ?? getCardRuleDefinition(copySnap)?.permanentSpell?.manaCost
    ?? parseManaCostString(copySnap.mana_cost)
  if (!free) {
    const payment = getManaPayment(caster, manaCost, undefined, false, false, ctx.seats)
    if (!payment) return { ok: false, error: 'Insufficient mana to cast the copy.' }
    spendManaPayment(caster, payment)
  }
  const stackItem = {
    id: randomUUID(),
    kind: 'spell',
    spellCopy: true,
    controllerSeatId: caster.id,
    ownerSeatId: caster.id,
    sourceCardId: copySnap.id,
    sourceZone,
    label: copySnap.name,
    cardSnapshot: copySnap,
    instructions,
    targets,
    ...(permType ? { permanentType: permType } : {}),
    ...(free ? { castWithoutPayingManaCost: true, freeCast: true } : {}),
    ...(targets.length > 0 ? { copyTargetSelectionPending: true, copyTargetIndex: 0 } : {}),
  }
  const stack = getRuntimeArray(ctx.turnState, 'stack')
  stack.push(stackItem)
  ctx.events.push({
    type: 'spell-copy-created',
    sourceCardId: ctx.stackObject.sourceCardId,
    cardName: copySnap.name,
    controllerSeatId: caster.id,
  })
  ctx.events.push({
    type: 'spell-cast',
    seatId: caster.id,
    cardId: copySnap.id,
    cardName: copySnap.name,
    typeLine: copySnap.type_line ?? '',
    manaValue: Number.isSafeInteger(copySnap.cmc) ? copySnap.cmc : 0,
    fromZone: sourceZone,
    sourceZone,
    castOriginZone: sourceZone,
    castOriginSeatId: caster.id,
    wasCast: true,
    stackObjectId: stackItem.id,
    spellCopy: true,
  })
  return { ok: true, stackItem }
}

// ============================================================================
// 7. Garth One-Eye built-in classic card templates + p65cCastCardCopies
//    Unified op for copying cards (exiled / graveyard / Garth classic 6) and
//    optionally casting copies (free or paid, instant/sorcery OR permanent!)
// ============================================================================
const GARTH_CARD_TEMPLATES = {
  Disenchant: {
    name: 'Disenchant',
    mana_cost: '{1}{W}',
    cmc: 2,
    type_line: 'Instant',
    colors: ['W'],
    oracle_text: 'Destroy target artifact or enchantment.',
    manaCostObj: { generic: 1, white: 1 },
    targets: [{ cardId: 'targetCard', requirePermanent: true, requireArtifactOrEnchantment: true }],
    program: [{ op: 'destroy', objects: { card: { slot: 'targetCardId' } } }],
  },
  Braingeyser: {
    name: 'Braingeyser',
    mana_cost: '{X}{U}{U}',
    cmc: 2,
    type_line: 'Sorcery',
    colors: ['U'],
    oracle_text: 'Target player draws X cards.',
    manaCostObj: { generic: 0, blue: 2 },
    targets: [{ seatId: 'targetSeat', requirePlayer: true }],
    program: [{ op: 'draw', players: { seat: { slot: 'targetSeatId' } }, amount: 1 }],
  },
  Terror: {
    name: 'Terror',
    mana_cost: '{1}{B}',
    cmc: 2,
    type_line: 'Instant',
    colors: ['B'],
    oracle_text: "Destroy target nonartifact, nonblack creature. It can't be regenerated.",
    manaCostObj: { generic: 1, black: 1 },
    targets: [{ cardId: 'targetCard', requirePermanent: true, requireCreature: true, where: { not: { types: ['Artifact'] }, notColor: 'B' } }],
    program: [{ op: 'destroy', objects: { card: { slot: 'targetCardId' } }, cantRegenerate: true }],
  },
  'Shivan Dragon': {
    name: 'Shivan Dragon',
    mana_cost: '{4}{R}{R}',
    cmc: 6,
    type_line: 'Creature — Dragon',
    power: '5',
    toughness: '5',
    colors: ['R'],
    keywords: ['Flying'],
    oracle_text: 'Flying\n{R}: Shivan Dragon gets +1/+0 until end of turn.',
    manaCostObj: { generic: 4, red: 2 },
    permanentType: 'creature',
  },
  Regrowth: {
    name: 'Regrowth',
    mana_cost: '{1}{G}',
    cmc: 2,
    type_line: 'Sorcery',
    colors: ['G'],
    oracle_text: 'Return target card from your graveyard to your hand.',
    manaCostObj: { generic: 1, green: 1 },
    targets: [{ cardId: 'targetCard', zone: 'graveyard', requireOwner: true }],
    program: [{ op: 'moveGraveyardCard', card: { slot: 'targetCardId' }, to: 'hand' }],
  },
  'Black Lotus': {
    name: 'Black Lotus',
    mana_cost: '{0}',
    cmc: 0,
    type_line: 'Artifact',
    colors: [],
    oracle_text: '{T}, Sacrifice Black Lotus: Add three mana of any one color.',
    manaCostObj: { generic: 0 },
    permanentType: 'artifact',
  },
}

function parseManaCostString(manaCostStr) {
  const cost = { generic: 0, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  if (typeof manaCostStr !== 'string') return cost
  for (const [, sym] of manaCostStr.matchAll(/\{([^}]+)\}/g)) {
    if (/^\d+$/.test(sym)) cost.generic += Number(sym)
    else if (sym === 'W') cost.white += 1
    else if (sym === 'U') cost.blue += 1
    else if (sym === 'B') cost.black += 1
    else if (sym === 'R') cost.red += 1
    else if (sym === 'G') cost.green += 1
    else if (sym === 'C') cost.colorless += 1
  }
  return cost
}

// ---------------------------------------------------------------------------
// 38. Taskmaster, Mercenary Mimic (#76): Until your next turn, becomes a copy
//     of up to one target creature on BF or creature card in GY, except name
//     Taskmaster, Mercenary Mimic and legendary Human Mercenary Villain creature.
// ---------------------------------------------------------------------------
const p64eTaskmasterCopy = defineOp({
  op: 'p64eTaskmasterCopy',
  fields: {},
  execute(ctx) {
    const src = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const targetId = slotCardId(ctx)
    if (!src || typeof targetId !== 'string') return undefined
    let template = findBattlefieldCard(ctx.seats, targetId)?.card ?? null
    if (!template) {
      for (const s of ctx.seats) {
        const c = (s.graveyardCards ?? []).find((x) => x.id === targetId)
        if (c) { template = c; break }
      }
    }
    if (!template) return undefined
    const parsedPower = Number.parseInt(String(template.power ?? ''), 10)
    const parsedToughness = Number.parseInt(String(template.toughness ?? ''), 10)
    pushContinuous(ctx, {
      sourceCardId: src.card.id,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      duration: 'untilControllerNextTurn',
      expiresForSeatId: ctx.stackObject.controllerSeatId,
      grantedAtTurnNumber: ctx.turnState.turnNumber ?? 1,
      createdTurnNumber: ctx.turnState.turnNumber ?? 1,
      controllerCompletedTurnsAtCreation: ctx.turnState.completedTurnsBySeatId?.[ctx.stackObject.controllerSeatId] ?? 0,
      targetCardId: src.card.id,
      affectedExits: { [src.card.id]: src.card.battlefieldExits ?? 0 },
      layer: 'copy',
      operation: {
        type: 'copyCharacteristics',
        name: 'Taskmaster, Mercenary Mimic',
        typeLine: 'Legendary Creature — Human Mercenary Villain',
        colors: [...(template.colors ?? [])],
        power: Number.isSafeInteger(parsedPower) ? parsedPower : 0,
        toughness: Number.isSafeInteger(parsedToughness) ? parsedToughness : 0,
        keywords: [...(template.keywords ?? [])],
        sourceTemplateCard: structuredClone(template),
      },
    })
    return undefined
  },
  describe: () => 'Taskmaster copy battlefield creature or graveyard creature card until next turn',
})

const p64fBloodthirstyAdversaryResolve = defineAdaptedOp({
  op: 'p64fBloodthirstyAdversaryResolve',
  fields: {
    count: integer({ min: 1, max: 99 }),
    targetIds: optional(arrayOf(string({ maxLength: 64 }))),
    bind: BINDING_NAME,
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (live) {
      adjustPermanentCounterForRules(live.seat, live.card, '+1/+1', step.count, ctx.events, ctx.turnState)
    }
    const targetIds = Array.isArray(step.targetIds) && step.targetIds.length > 0
      ? step.targetIds
      : (ctx.stackObject.targets ?? []).map((t) => t?.cardId).filter((id) => typeof id === 'string')
    const copies = []
    controller.exileCards ??= []
    for (const cid of targetIds) {
      const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === cid)
      if (idx === -1) continue
      const [card] = controller.graveyardCards.splice(idx, 1)
      card.exiledFaceDown = false
      controller.exileCards.push(card)
      ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: controller.id, cardName: card.name, fromZone: 'graveyard' })
      copies.push({ cardId: card.id, seatId: controller.id, zone: 'exile', copyCard: structuredClone(card) })
    }
    controller.graveyardCount = (controller.graveyardCards ?? []).length
    ctx.bindings[step.bind] = copies
    return undefined
  },
  describe: () => 'put +1/+1 counters on source, exile targeted graveyard spells, and bind copies',
})

// ---------------------------------------------------------------------------
// 8. Twilight Diviner (#70): copy one of the bound entering creatures
// ---------------------------------------------------------------------------
const p64fTwilightDivinerCopy = defineAdaptedOp({
  op: 'p64fTwilightDivinerCopy',
  decides: true,
  fields: {
    entering: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const ids = readBoundCardIds(ctx, step.entering)
    const candidates = ids.map((id) => {
      const live = findBattlefieldCard(ctx.seats, id)
      if (live) return { cardId: id, card: live.card }
      const lki = (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e.cardId === id)
      return lki?.card ? { cardId: id, card: lki.card } : null
    }).filter(Boolean)
    if (candidates.length === 0) return undefined

    let chosenCard = candidates[0].card
    if (candidates.length > 1) {
      if (resume.stage !== 'chosen') {
        return {
          suspend: {
            stage: 'chosen',
            decision: {
              kind: 'chooseOption',
              chooserSeatId: controller.id,
              prompt: 'Twilight Diviner: choose one of those creatures to copy.',
              options: candidates.map((c) => ({ value: c.cardId, label: c.card.name ?? c.cardId })),
            },
          },
        }
      }
      const picked = candidates.find((c) => c.cardId === resume.answer?.value)
      chosenCard = picked ? picked.card : candidates[0].card
    }

    createCardCopyTokenForRules(ctx.seats, ctx.turnState, controller, chosenCard, {}, ctx.events)
    return undefined
  },
  describe: () => 'create a token copy of one of the bound entering creatures',
})

// ============================================================================
// #3 Chef's Kiss: Gain control of target spell that targets only a single
//    permanent or player. Copy it, then reselect the targets at random for
//    the spell and the copy. The new targets can't be you or a permanent you control.
// ============================================================================
const p65aChefsKiss = defineOp({
  op: 'p65aChefsKiss',
  fields: { stackObject: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const stack = ctx.turnState.stack ?? []
    const original = stack.find((item) => item.id === step.stackObject && item.kind === 'spell' && item.id !== ctx.stackObject.id)
    if (!original) return undefined
    const youSeatId = ctx.stackObject.controllerSeatId

    // Gain control of original spell.
    original.controllerSeatId = youSeatId

    // Create a copy on top of the stack.
    const copy = structuredClone(original)
    copy.id = randomUUID()
    copy.spellCopy = true
    copy.controllerSeatId = youSeatId
    copy.ownerSeatId = youSeatId
    copy.copyTargetSelectionPending = false
    stack.push(copy)
    ctx.events.push({
      type: 'spell-copied',
      seatId: youSeatId,
      sourceCardId: original.sourceCardId,
      copyStackObjectId: copy.id,
      cardName: original.cardSnapshot?.name ?? '',
      spellType: original.cardSnapshot?.type_line ?? '',
      stackObjectSnapshot: structuredClone(copy),
    })

    const reselectRandomExcludingYou = (spellObj) => {
      if (!Array.isArray(spellObj.targets) || spellObj.targets.length === 0) {
        spellObj.targets = inferTargetsFromInstructions(spellObj.instructions ?? [])
      }
      if (!Array.isArray(spellObj.targets) || spellObj.targets.length === 0) return
      const currentTarget = spellObj.targets[0]
      const rawCandidates = newTargetCandidates(ctx.seats, ctx.turnState, spellObj, 0, { distinct: false })
      // Include current target if it is not you and not a permanent you control, plus all legal candidates excluding you/yours.
      const filtered = []
      const seen = new Set()
      const addIfAllowed = (cand) => {
        if (!cand?.target) return
        if (cand.kind === 'seat' && cand.id === youSeatId) return
        if (cand.kind === 'card') {
          const holder = findBattlefieldCard(ctx.seats, cand.id)
          if (holder && holder.seat.id === youSeatId) return
        }
        const key = `${cand.kind}:${cand.id}`
        if (seen.has(key)) return
        seen.add(key)
        filtered.push(cand)
      }
      // Check current target too if it's still legal and not you/yours.
      if (typeof currentTarget?.seatId === 'number' && currentTarget.seatId !== youSeatId) {
        addIfAllowed({ kind: 'seat', id: currentTarget.seatId, target: structuredClone(currentTarget) })
      } else if (typeof currentTarget?.cardId === 'string') {
        const holder = findBattlefieldCard(ctx.seats, currentTarget.cardId)
        if (holder && holder.seat.id !== youSeatId) {
          addIfAllowed({ kind: 'card', id: currentTarget.cardId, target: structuredClone(currentTarget) })
        }
      }
      for (const c of rawCandidates) addIfAllowed(c)
      if (filtered.length === 0) return
      const picked = filtered[randomInt(filtered.length)]
      replaceTarget(ctx.seats, spellObj, 0, picked.target)
      ctx.events.push({
        type: 'spell-targeted',
        seatId: spellObj.controllerSeatId,
        ...(typeof picked.target.cardId === 'string'
          ? { cardId: picked.target.cardId, targetCardId: picked.target.cardId }
          : { targetSeatId: picked.target.seatId }),
        spellCardId: spellObj.sourceCardId,
        spellType: spellObj.cardSnapshot?.type_line ?? '',
        stackObjectId: spellObj.id,
        targetChanged: true,
      })
    }

    reselectRandomExcludingYou(original)
    reselectRandomExcludingYou(copy)
    return undefined
  },
})

// ============================================================================
// #37 Mimeoplasm, Revered One: As Mimeoplasm enters, exile up to X creature
//     cards from your graveyard; enters with 3 +1/+1 counters per exiled card.
// ============================================================================
const p65aMimeoplasmEntry = defineOp({
  op: 'p65aMimeoplasmEntry',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const mimeo = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const mimeoCardId = mimeo?.card?.id ?? ctx.stackObject.sourceCardId
    const mimeoExits = mimeo?.card?.battlefieldExits ?? ctx.stackObject.cardSnapshot?.battlefieldExits ?? 0
    if (!seat || typeof mimeoCardId !== 'string') return undefined
    const maxX = Math.max(0, Number.isSafeInteger(ctx.stackObject.xValue) ? ctx.stackObject.xValue
      : (Number.isSafeInteger(ctx.stackObject.cardSnapshot?.spellXValue) ? ctx.stackObject.cardSnapshot.spellXValue
        : (Number.isSafeInteger(mimeo?.card?.announcedX) ? mimeo.card.announcedX
          : (Number.isSafeInteger(mimeo?.card?.resolvedXValue) ? mimeo.card.resolvedXValue : 0))))
    if (resume?.state) {
      const picked = Array.isArray(resume.answer?.cardIds)
        ? resume.answer.cardIds
        : Array.isArray(resume.answer?.selectedCardIds)
          ? resume.answer.selectedCardIds
        : (typeof resume.answer?.value === 'string' && resume.answer.value ? [resume.answer.value] : [])
      let exiledCount = 0
      for (const cid of picked.slice(0, maxX)) {
        const gIdx = (seat.graveyardCards ?? []).findIndex((c) => c.id === cid)
        if (gIdx < 0) continue
        const card = seat.graveyardCards[gIdx]
        const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: seat.id, targetSeatId: seat.id })
        if (!moved.ok) continue
        linkExiledCard(card, ctx.stackObject, mimeoCardId)
        ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id, cardName: card.name, from: 'graveyard' })
        exiledCount += 1
      }
      if (exiledCount > 0) {
        if (mimeo) {
          adjustPermanentCounterForRules(mimeo.seat, mimeo.card, '+1/+1', exiledCount * 3, ctx.events, ctx.turnState)
        } else if (ctx.stackObject?.kind === 'spell') {
          ctx.stackObject.entryPlusOneCounters = Math.min(999,
            (Number.isSafeInteger(ctx.stackObject.entryPlusOneCounters) ? ctx.stackObject.entryPlusOneCounters : 0) + exiledCount * 3)
        }
      }
      return undefined
    }
    if (maxX <= 0) return undefined
    const candidates = (seat.graveyardCards ?? [])
      .filter((c) => /\bCreature\b/i.test(String(c?.type_line ?? '')))
      .map((c) => ({ id: c.id, name: c.name, seatId: seat.id }))
    if (candidates.length === 0) return undefined
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: seat.id,
        prompt: `Mimeoplasm, Revered One: Exile up to ${maxX} creature card(s) from your graveyard.`,
        min: 0,
        max: Math.min(maxX, candidates.length),
        options: candidates,
      },
      state: { maxX },
    }
  },
})

// ============================================================================
// #39 Mizzix, Replica Rider: Whenever you cast a spell from anywhere other than
//     your hand, you may pay {1}{U/R}. If you do, copy that spell (choose new
//     targets). If the copy is a permanent spell, it gains haste and
//     "At the beginning of your end step, sacrifice this permanent."
// ============================================================================
const p65aMizzixCopySpell = defineOp({
  op: 'p65aMizzixCopySpell',
  decides: true,
  fields: { stackObjectFrom: BINDING_NAME },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const bound = [ctx.bindings?.[step.stackObjectFrom]].flat()[0]
    const targetStackId = bound?.stackObjectId ?? bound?.id ?? ctx.stackObject.eventStackObjectId
    const stack = ctx.turnState.stack ?? []
    const original = stack.find((item) => item.id === targetStackId && item.kind === 'spell')
    if (!original) return undefined

    if (resume?.state) {
      const choice = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      if (choice !== 'payU' && choice !== 'payR') return undefined
      const cost = choice === 'payU' ? { generic: 1, blue: 1 } : { generic: 1, red: 1 }
      const payment = getManaPayment(seat, cost)
      if (!payment) return undefined
      spendManaPayment(seat, payment)

      const copy = structuredClone(original)
      copy.id = randomUUID()
      copy.spellCopy = true
      copy.controllerSeatId = seat.id
      copy.ownerSeatId = seat.id
      const tl = String(copy.cardSnapshot?.type_line ?? '').split('—', 1)[0]
      const isPermanentSpell = !/\b(?:Instant|Sorcery)\b/i.test(tl)
      if (isPermanentSpell) {
        copy.p65aGrantedPermanentHaste = true
        copy.p65aGrantedEndStepSacrificeSeatId = seat.id
      }
      stack.push(copy)
      ctx.events.push({
        type: 'spell-copied',
        seatId: seat.id,
        sourceCardId: original.sourceCardId,
        copyStackObjectId: copy.id,
        cardName: original.cardSnapshot?.name ?? '',
        spellType: original.cardSnapshot?.type_line ?? '',
        stackObjectSnapshot: structuredClone(copy),
      })
      return undefined
    }

    const canU = Boolean(getManaPayment(seat, { generic: 1, blue: 1 }))
    const canR = Boolean(getManaPayment(seat, { generic: 1, red: 1 }))
    if (!canU && !canR) return undefined
    const options = []
    if (canU) options.push({ value: 'payU', label: 'Pay {1}{U} to copy' })
    if (canR) options.push({ value: 'payR', label: 'Pay {1}{R} to copy' })
    options.push({ value: 'decline', label: 'Decline' })
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: `Mizzix, Replica Rider: You may pay {1}{U/R} to copy ${original.cardSnapshot?.name ?? 'that spell'}.`,
        options,
      },
      state: { targetStackId },
    }
  },
})

// ============================================================================
// 17. p65cAshlingCopy — Ashling, the Limitless: copy sacrificed nontoken Elemental,
//     haste UEOT, at beginning of your next end step sacrifice unless pay {W}{U}{B}{R}{G}
// ============================================================================
const p65cAshlingCopy = defineOp({
  op: 'p65cAshlingCopy',
  fields: { cardFrom: BINDING_NAME },
  execute(ctx, step) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const bound = [ctx.bindings?.[step.cardFrom]].flat()[0]
    const cardId = bound?.cardId ?? bound?.value
    if (typeof cardId !== 'string') return undefined
    const copies = replaceTokenCreation(ctx.seats, ctx.turnState, ctx.stackObject,
      { seatId: controllerSeatId, amount: 1, typeLine: 'Creature — Elemental' }, ctx.events)
    ctx.turnState.delayedTriggers ??= []
    for (let i = 0; i < copies; i += 1) {
      const token = copyCreatureTokenForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        targetCardId: cardId,
        anyPermanent: true,
        lastKnown: true,
        targetController: 'any',
        temporaryKeywords: ['Haste'],
      }, ctx.events)
      if (!token || typeof token !== 'object') break
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({
        id: randomUUID(),
        targetCardId: token.id,
        duration: 'untilEndOfTurn',
        layer: 'ability',
        operation: { type: 'addKeyword', keyword: 'Haste' },
        timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
      ctx.turnState.delayedTriggers.push({
        id: randomUUID(),
        controllerSeatId,
        sourceCardId: ctx.stackObject.sourceCardId,
        sourceName: 'Ashling, the Limitless',
        label: 'Sacrifice the Elemental token copy unless you pay {W}{U}{B}{R}{G}.',
        when: { events: ['turn-end-step-begins'], seatId: controllerSeatId },
        bindings: {},
        program: [{
          do: 'payCost',
          payer: 'you',
          mana: { white: 1, blue: 1, black: 1, red: 1, green: 1 },
          prompt: `Pay {W}{U}{B}{R}{G} to keep ${token.name}, or sacrifice it.`,
          payLabel: 'Pay {W}{U}{B}{R}{G}',
          declineLabel: 'Sacrifice it',
          then: [],
          else: [{ op: 'sacrifice', objects: { card: token.id } }],
        }],
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
      })
    }
    return undefined
  },
  describe: () => 'create token copy of sacrificed Elemental with haste and end-step WUBRG upkeep sacrifice',
})

export const p65cCastCardCopies = defineOp({
  op: 'p65cCastCardCopies',
  decides: true,
  fields: {
    mode: literal('fromBinding', 'garthOneEye', 'randomThreeNoncreatureNonland', 'mizzixMastery', 'exileAndCastIds'),
    cardsFrom: optional(BINDING_NAME),
    targetCardId: optional(string({ maxLength: 64 })),
    cardIds: optional(arrayOf(string({ maxLength: 64 }), { min: 0, max: 100 })),
    copiesPerCard: optional(QUANTITY),
    free: optional(boolean()),
    loseLifeOnCast: optional(integer({ min: 1, max: 20 })),
    bindCastCount: optional(BINDING_NAME),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    // Garth One-Eye: choose unchosen name among 6 classic cards, create copy, may cast
    if (step.mode === 'garthOneEye') {
      const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
      if (!source) return undefined
      source.garthChosenNames ??= []
      const state = resume.state ?? { phase: 'chooseName' }
      if (!resume.state) {
        const available = Object.keys(GARTH_CARD_TEMPLATES).filter((name) => !source.garthChosenNames.includes(name))
        if (available.length === 0) return undefined
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: 'Choose a card name that has not been chosen for Garth One-Eye.',
            options: available.map((name) => ({ value: name, label: name })),
          },
          state: { phase: 'chooseName' },
        }
      }
      if (state.phase === 'chooseName') {
        const chosenName = resume.answer?.value
        const tpl = GARTH_CARD_TEMPLATES[chosenName]
        if (!tpl || source.garthChosenNames.includes(chosenName)) return undefined
        source.garthChosenNames.push(chosenName)
        const canPay = Boolean(getManaPayment(controller, tpl.manaCostObj, undefined, false, false, ctx.seats))
        return {
          decision: {
            type: 'yesNo',
            chooserSeatId: controller.id,
            prompt: `Cast the copy of ${chosenName}?${canPay ? '' : ' (Cannot currently afford mana cost)'}`,
            yesLabel: `Cast ${chosenName}`,
            noLabel: 'Decline',
          },
          state: { phase: 'confirmCast', chosenName },
        }
      }
      if (state.phase === 'confirmCast' && resume.answer?.value === 'yes') {
        const tpl = GARTH_CARD_TEMPLATES[state.chosenName]
        if (!tpl) return undefined
        const cardObj = {
          id: randomUUID(),
          ownerSeatId: controller.id,
          name: tpl.name,
          mana_cost: tpl.mana_cost,
          cmc: tpl.cmc,
          type_line: tpl.type_line,
          colors: tpl.colors,
          keywords: tpl.keywords ?? [],
          oracle_text: tpl.oracle_text,
          ...(tpl.power !== undefined ? { power: tpl.power, toughness: tpl.toughness } : {}),
          scryfall_uri: `garth:${tpl.name}`,
        }
        castCardCopyOntoStack(ctx, controller, cardObj, { free: false, sourceZone: 'outside', garthTemplate: tpl })
      }
      return undefined
    }

    // Capricious Hellraiser: exile 3 random from your graveyard, choose noncreature nonland, copy & may cast free
    if (step.mode === 'randomThreeNoncreatureNonland') {
      if (!resume.state) {
        const gy = [...(controller.graveyardCards ?? [])]
        const exiledIds = []
        const toExile = Math.min(3, gy.length)
        for (let i = 0; i < toExile; i += 1) {
          const idx = randomInt(gy.length)
          const [picked] = gy.splice(idx, 1)
          if (!picked) continue
          picked.ownerSeatId ??= controller.id
          linkExiledCard(picked, ctx.stackObject)
          const moved = moveCardToExile(ctx.seats, {
            id: picked.id, sourceZone: 'graveyard', sourceSeatId: controller.id, targetSeatId: picked.ownerSeatId,
          })
          if (moved.ok) {
            exiledIds.push(picked.id)
            ctx.events.push({ type: 'card-exiled', seatId: controller.id, cardId: picked.id, cardName: picked.name })
          }
        }
        const eligible = exiledIds
          .map((id) => findCardInAnyZone(ctx.seats, id)?.card)
          .filter((c) => {
            if (!c) return false
            const front = String(c.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
            return !/\bCreature\b/i.test(front) && !/\bLand\b/i.test(front)
          })
        if (eligible.length === 0) return undefined
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: 'Choose a noncreature, nonland card to copy and optionally cast without paying its mana cost.',
            options: [
              ...eligible.map((c) => ({ value: `cast:${c.id}`, label: `Copy & cast ${c.name}` })),
              { value: '__decline__', label: 'Decline to cast' },
            ],
          },
          state: { eligibleIds: eligible.map((c) => c.id) },
        }
      }
      const val = resume.answer?.value
      if (typeof val === 'string' && val.startsWith('cast:')) {
        const cid = val.slice(5)
        const card = findCardInAnyZone(ctx.seats, cid)?.card
        if (card) castCardCopyOntoStack(ctx, controller, card, { free: true, sourceZone: 'exile' })
      }
      return undefined
    }

    // mode === 'fromBinding' | 'mizzixMastery' | 'exileAndCastIds'
    const state = resume.state ?? (() => {
      const queue = []
      const copies = step.copiesPerCard === undefined
        ? 1
        : Math.max(0, Math.min(100, evaluateQuantity(ctx, step.copiesPerCard)))
      if (step.mode === 'mizzixMastery') {
        const isOverloaded = ctx.stackObject?.overloaded === true || ctx.stackObject?.overloadPaid === true
        const gy = [...(controller.graveyardCards ?? [])]
        const targets = isOverloaded
          ? gy.filter((c) => /\b(?:Instant|Sorcery)\b/i.test(String(c.type_line ?? '').split('//', 1)[0]))
          : gy.filter((c) => c.id === step.targetCardId)
        for (const card of targets) {
          card.ownerSeatId ??= controller.id
          linkExiledCard(card, ctx.stackObject)
          const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: controller.id, targetSeatId: card.ownerSeatId })
          if (moved.ok) {
            ctx.events.push({ type: 'card-exiled', seatId: controller.id, cardId: card.id, cardName: card.name })
            for (let i = 0; i < copies; i += 1) queue.push(card.id)
          }
        }
      } else if (step.mode === 'exileAndCastIds') {
        for (const cid of step.cardIds ?? []) {
          const card = (controller.graveyardCards ?? []).find((c) => c.id === cid)
          if (!card) continue
          card.ownerSeatId ??= controller.id
          linkExiledCard(card, ctx.stackObject)
          const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: controller.id, targetSeatId: card.ownerSeatId })
          if (moved.ok) {
            ctx.events.push({ type: 'card-exiled', seatId: controller.id, cardId: card.id, cardName: card.name })
            for (let i = 0; i < copies; i += 1) queue.push(card.id)
          }
        }
      } else {
        const bound = [ctx.bindings?.[step.cardsFrom]].flat().filter((e) => typeof e?.cardId === 'string')
        for (const entry of bound) {
          for (let i = 0; i < copies; i += 1) queue.push(entry.cardId)
        }
      }
      return { queue, castCount: 0 }
    })()

    if (resume.state) {
      const val = resume.answer?.value
      if (val === '__done__') {
        if (step.bindCastCount) ctx.bindings[step.bindCastCount] = { value: state.castCount }
        return undefined
      }
      if (typeof val === 'string' && val.startsWith('cast:')) {
        const idx = Number(val.slice(5))
        const cid = state.queue[idx]
        if (typeof cid === 'string') {
          state.queue.splice(idx, 1)
          const found = findCardInAnyZone(ctx.seats, cid)
          if (found?.card) {
            const res = castCardCopyOntoStack(ctx, controller, found.card, { free: step.free === true, sourceZone: 'exile' })
            if (res.ok) {
              state.castCount += 1
              if (Number.isSafeInteger(step.loseLifeOnCast) && step.loseLifeOnCast > 0) {
                const curLife = Number.isSafeInteger(controller.lifeTotal) ? controller.lifeTotal : (Number(controller.life) || 20)
                controller.lifeTotal = curLife - step.loseLifeOnCast
                if (typeof controller.life === 'number') controller.life = controller.lifeTotal
                ctx.events.push({ type: 'life-changed', seatId: controller.id, delta: -step.loseLifeOnCast, lifeTotal: controller.lifeTotal })
              }
            }
          }
        }
      }
    }

    const availableOptions = []
    for (let i = 0; i < state.queue.length; i += 1) {
      const found = findCardInAnyZone(ctx.seats, state.queue[i])
      if (!found?.card) continue
      const front = String(found.card.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
      if (/\bLand\b/i.test(front)) continue
      if (step.free !== true) {
        const mc = getCardSpell(found.card)?.manaCost
          ?? getCardRuleDefinition(found.card)?.permanentSpell?.manaCost
          ?? parseManaCostString(found.card.mana_cost)
        if (!getManaPayment(controller, mc, undefined, false, false, ctx.seats)) continue
      }
      availableOptions.push({ value: `cast:${i}`, label: `Cast copy of ${found.card.name}` })
    }
    if (availableOptions.length === 0) {
      if (step.bindCastCount) ctx.bindings[step.bindCastCount] = { value: state.castCount }
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: step.free === true
          ? 'You may cast a copy without paying its mana cost.'
          : 'You may cast a copy (paying its mana cost).',
        options: [
          ...availableOptions,
          { value: '__done__', label: 'Done / Decline' },
        ],
      },
      state,
    }
  },
  describe: () => 'copy exiled or named cards and optionally cast the copies',
})

// ============================================================================
// 10. p65cCopyCastSpellWithExceptions — Jackal, Tawnos the Toymaker, Sea Gate Stormcaller
// ============================================================================
export const p65cCopyCastSpellWithExceptions = defineOp({
  op: 'p65cCopyCastSpellWithExceptions',
  decides: true,
  fields: {
    stackObjectId: optional(string({ maxLength: 64 })),
    count: optional(integer({ min: 1, max: 10 })),
    optional: optional(boolean()),
    nonlegendary: optional(boolean()),
    addArtifactType: optional(boolean()),
    mayChooseNewTargets: optional(boolean()),
  },
  execute(ctx, step, resume = {}) {
    const targetId = resume.state?.targetId ?? step.stackObjectId ?? ctx.stackObject?.eventStackObjectId
    const spell = getStackObjectByIdOrLki(ctx.turnState, targetId)
    if (!spell || spell.kind !== 'spell') return undefined
    if (step.optional === true && !resume.state) {
      return {
        decision: {
          type: 'yesNo',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: `Copy ${spell.cardSnapshot?.name ?? 'that spell'}?`,
          yesLabel: 'Copy',
          noLabel: 'Decline',
        },
        state: { targetId },
      }
    }
    if (step.optional === true && resume.answer?.value !== 'yes') return undefined
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const before = new Set(stack.map((item) => item.id))
    copyStackObjectForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
      sourceStackObjectSnapshot: structuredClone(spell),
      copyCount: step.count ?? 1,
      ...(step.nonlegendary === true ? { nonlegendary: true } : {}),
      ...(step.mayChooseNewTargets === true ? { mayChooseNewTargets: true } : {}),
    }, ctx.events)
    if (step.addArtifactType === true) {
      for (const copy of stack) {
        if (before.has(copy.id) || copy.kind !== 'spell' || !copy.cardSnapshot) continue
        applyTokenCopyExceptions(copy.cardSnapshot, { addTypes: ['Artifact'] })
      }
    }
    return undefined
  },
  describe: () => 'copy a cast spell with optional copy exceptions',
})

export const COPIES_SPELL_AND_CAST_OPS = [
  p64eTaskmasterCopy,
  p64fBloodthirstyAdversaryResolve,
  p64fTwilightDivinerCopy,
  p65aChefsKiss,
  p65aMimeoplasmEntry,
  p65aMizzixCopySpell,
  p65cAshlingCopy,
  p65cCastCardCopies,
  p65cCopyCastSpellWithExceptions,
]
