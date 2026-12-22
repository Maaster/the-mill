// Comprehensive Rules domain effect operations: layers-pt-type-color.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { createCardCopyTokenForRules, putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { adjustPermanentCounterForRules, exilePermanentForRules } from '../../../rules-state.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { setChaosMoonModeThisTurn } from '../../domains/zone-and-target-rules.mjs'
import { getDimensionalBreachPoolById, registerDimensionalBreachPool } from '../../domains/zone-statics-and-locks.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { BINDING_NAME, liveSourceEntry, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { arrayOf, integer, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  defineAdaptedOp,
  getCardTypesFromLine,
  isPermanentTypeLine,
  readBoundCardIds,
  selectedIdsFromAnswer,
  slotCardId,
  typeHead,
} from './op-context-helpers.mjs'
import { addP65eCounter, findExileCard, pushContinuous, putCardInExile, syncCounts } from './op-zone-helpers.mjs'

function creatureSubtypesOf(typeLine) {
  const parts = String(typeLine ?? '').split(/\s+[—-]\s+/, 2)
  if (parts.length < 2) return []
  return parts[1].trim().split(/\s+/).filter(Boolean)
}

// ---------------------------------------------------------------------------
// 55. Winter, Cynical Opportunist (#86): exile any number of GY cards with 4+ card types among them -> put permanent with finality counter
// ---------------------------------------------------------------------------
const p65dWinterEndStep = defineOp({
  op: 'p65dWinterEndStep',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const gy = controller.graveyardCards ?? []
    const allTypes = new Set()
    for (const c of gy) for (const t of getCardTypesFromLine(c.type_line)) allTypes.add(t)
    const st = resume.state ? structuredClone(resume.state) : { phase: 'exile', exiledIds: [] }

    if (!resume.state) {
      if (allTypes.size < 4) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'You may exile any number of cards from your graveyard with four or more card types among them (choose 0 to decline).',
          min: 0,
          max: gy.length,
          options: gy.map((c) => ({ id: c.id, name: `${c.name} (${getCardTypesFromLine(c.type_line).join('/')})`, seatId: controller.id })),
        },
        state: st,
      }
    }

    if (st.phase === 'exile') {
      const pickedIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
      if (pickedIds.length === 0) return undefined
      const pickedCards = pickedIds.map((id) => gy.find((c) => c.id === id)).filter(Boolean)
      const typeSet = new Set()
      for (const c of pickedCards) for (const t of getCardTypesFromLine(c.type_line)) typeSet.add(t)
      if (typeSet.size < 4) return undefined
      for (const c of pickedCards) {
        const idx = controller.graveyardCards.findIndex((g) => g.id === c.id)
        if (idx >= 0) {
          controller.graveyardCards.splice(idx, 1)
          putCardInExile(controller, c)
          st.exiledIds.push(c.id)
        }
      }
      controller.graveyardCount = controller.graveyardCards.length
      const perms = pickedCards.filter((c) => isPermanentTypeLine(c.type_line))
      if (perms.length === 0) return undefined
      if (perms.length === 1) {
        const card = perms[0]
        const exIdx = controller.exileCards.findIndex((e) => e.id === card.id)
        if (exIdx >= 0) {
          controller.exileCards.splice(exIdx, 1)
          controller.exileCount = controller.exileCards.length
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'exile')
          const placed = findBattlefieldCard(ctx.seats, card.id)
          if (placed) adjustPermanentCounterForRules(placed.seat, placed.card, 'finality', 1, ctx.events, ctx.turnState)
        }
        return undefined
      }
      st.phase = 'pickPerm'
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Choose a permanent card from among the exiled cards to put onto the battlefield with a finality counter.',
          options: perms.map((c) => ({ value: c.id, label: c.name })),
        },
        state: st,
      }
    }

    if (st.phase === 'pickPerm') {
      const val = resume.answer?.value
      if (typeof val === 'string' && st.exiledIds.includes(val)) {
        const exIdx = (controller.exileCards ?? []).findIndex((e) => e.id === val)
        if (exIdx >= 0) {
          const [card] = controller.exileCards.splice(exIdx, 1)
          controller.exileCount = controller.exileCards.length
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'exile')
          const placed = findBattlefieldCard(ctx.seats, card.id)
          if (placed) adjustPermanentCounterForRules(placed.seat, placed.card, 'finality', 1, ctx.events, ctx.turnState)
        }
      }
    }
    return undefined
  },
  describe: () => 'exile any number of graveyard cards with 4+ card types among them, put a permanent from among them onto BF with finality counter',
})

// ============================================================================
// #68 Dimensional Breach:
//     Exile all permanents. For as long as any of those cards remain exiled,
//     at the beginning of each player's upkeep, that player returns one of the
//     exiled cards they own to the battlefield.
// ============================================================================
const p65eDimensionalBreach = defineOp({
  op: 'p65eDimensionalBreach',
  fields: {},
  execute(ctx) {
    const allPerms = (ctx.seats ?? []).flatMap((s) => (s.battlefieldCards ?? []).filter((c) => c.isPhasedOut !== true).map((c) => ({ seat: s, card: c })))
    const exiledIds = []
    for (const { seat, card } of allPerms) {
      const res = exilePermanentForRules(ctx.seats, ctx.turnState, card.id)
      if (res) {
        ctx.events.push({ type: 'permanent-exiled', seatId: seat.id, cardId: card.id })
        if (card.isToken !== true && findExileCard(ctx.seats, card.id)) {
          exiledIds.push(card.id)
        }
      }
    }
    if (exiledIds.length > 0) {
      registerDimensionalBreachPool(ctx.turnState, exiledIds, 'Dimensional Breach')
    }
    return undefined
  },
  describe: () => 'exile all permanents and register Dimensional Breach upkeep return pool',
})

const p65eDimensionalBreachUpkeep = defineOp({
  op: 'p65eDimensionalBreachUpkeep',
  decides: true,
  fields: { poolId: string({ maxLength: 64 }), player: PLAYER_REF },
  execute(ctx, step, resume = {}) {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat || seat.isEliminated) return undefined
    const pool = getDimensionalBreachPoolById(ctx.turnState, step.poolId)
    if (!pool) return undefined
    const owned = []
    for (const id of pool.cardIds) {
      const found = findExileCard(ctx.seats, id)
      if (!found) continue
      const ownerId = Number.isSafeInteger(found.card.ownerSeatId) ? found.card.ownerSeatId : found.seat.id
      if (ownerId === seat.id) owned.push({ id: found.card.id, name: found.card.name, seatId: seat.id })
    }
    if (owned.length === 0) return undefined
    if (!resume?.state) {
      if (owned.length === 1) {
        const found = findExileCard(ctx.seats, owned[0].id)
        if (found) {
          const [card] = found.seat.exileCards.splice(found.index, 1)
          syncCounts(found.seat)
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'exile')
        }
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: 'Dimensional Breach: Choose one of the exiled cards you own to return to the battlefield.',
          min: 1,
          max: 1,
          options: owned,
        },
        state: { ownedIds: owned.map((o) => o.id) },
      }
    }
    const [pickedId] = selectedIdsFromAnswer(resume.answer)
    const chosenId = resume.state.ownedIds.includes(pickedId) ? pickedId : resume.state.ownedIds[0]
    const found = findExileCard(ctx.seats, chosenId)
    if (found) {
      const [card] = found.seat.exileCards.splice(found.index, 1)
      syncCounts(found.seat)
      putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'exile')
    }
    return undefined
  },
  describe: () => 'return one exiled card owned by upkeep player from Dimensional Breach pool',
})

// ============================================================================
// #76 Resplendent Marshal:
//     You may exile another creature card from your graveyard. When you do,
//     put a +1/+1 counter on each creature you control other than this creature
//     that shares a creature type with the exiled card.
// ============================================================================
const p65eResplendentMarshal = defineOp({
  op: 'p65eResplendentMarshal',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const sourceId = ctx.stackObject.sourceCardId
    const gyCreatures = (you.graveyardCards ?? []).filter((c) => c.id !== sourceId && /\bCreature\b/i.test(typeHead(c)))
    if (!resume?.state) {
      if (gyCreatures.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Resplendent Marshal: You may exile another creature card from your graveyard.',
          min: 0,
          max: 1,
          options: gyCreatures.map((c) => ({ id: c.id, name: c.name, seatId: you.id })),
        },
        state: { phase: 'pick' },
      }
    }
    const [pickedId] = selectedIdsFromAnswer(resume.answer)
    if (!pickedId) return undefined
    const card = gyCreatures.find((c) => c.id === pickedId)
    if (!card) return undefined
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
    if (!moved.ok) return undefined
    ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: card.id, fromZone: 'graveyard', from: 'graveyard' })
    const exiledTypes = new Set(creatureSubtypesOf(card.type_line).map((t) => t.toLowerCase()))
    const hasChangeling = (card.keywords ?? []).some((k) => String(k).toLowerCase() === 'changeling')
    for (const perm of you.battlefieldCards ?? []) {
      if (perm.id === sourceId || perm.isPhasedOut === true) continue
      const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!isCreature(perm, ch)) continue
      const permHasAll = ch.allCreatureTypes === true || (ch.keywords ?? []).some((k) => String(k).toLowerCase() === 'changeling')
      const permSubtypes = creatureSubtypesOf(ch.typeLine).map((t) => t.toLowerCase())
      if (hasChangeling || permHasAll || permSubtypes.some((t) => exiledTypes.has(t))) {
        addP65eCounter(ctx, perm.id, '+1/+1', 1)
      }
    }
    return undefined
  },
  describe: () => 'optionally exile another graveyard creature and buff creatures sharing a creature type',
})

const p65fBindDifferentPlayers = defineOp({
  op: 'p65fBindDifferentPlayers',
  fields: { a: PLAYER_REF, b: PLAYER_REF, bind: BINDING_NAME },
  execute(ctx, step) {
    const pa = resolvePlayer(ctx, step.a)
    const pb = resolvePlayer(ctx, step.b)
    ctx.bindings[step.bind] = { value: (pa && pb && pa.id !== pb.id) ? 1 : 0 }
    return undefined
  },
  describe: () => 'check whether two players are different',
})

// ---------------------------------------------------------------------------
// 21. #69 Bitter Feud: record two chosen players on source
// ---------------------------------------------------------------------------
const p65fSetBitterFeudPlayers = defineOp({
  op: 'p65fSetBitterFeudPlayers',
  fields: {
    firstPlayer: PLAYER_REF,
    secondPlayer: PLAYER_REF,
  },
  execute(ctx, step) {
    const targetCard = liveSourceEntry(ctx)?.card ?? (ctx.stackObject?.kind === 'spell' ? ctx.stackObject.cardSnapshot : null)
    const p1 = resolvePlayer(ctx, step.firstPlayer)
    const p2 = resolvePlayer(ctx, step.secondPlayer)
    if (!targetCard || !p1 || !p2) return undefined
    targetCard.chosenPlayerSeatId = p1.id
    targetCard.secondChosenPlayerSeatId = p2.id
    return undefined
  },
  describe: () => 'record two chosen players on Bitter Feud',
})

// #61 Stromgald Spy: defending player plays with hand revealed while source remains on battlefield; source assigns no combat damage this turn.
export const stromgaldSpyRevealHand = defineOp({
  op: 'stromgaldSpyRevealHand',
  fields: {
    player: PLAYER_REF,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
    if (seat && source) {
      addPlayerEffect(ctx.turnState, {
        kind: 'playWithHandRevealedWhileSourceOnBattlefield',
        seatId: seat.id,
        sourceCardId: source.id,
        sourceBattlefieldExits: source.battlefieldExits ?? 0,
        expires: 'game',
        createdTurnNumber: ctx.turnState.turnNumber,
      })
    }
    if (source) {
      source.assignsNoCombatDamageTurnNumber = ctx.turnState.turnNumber
    }
    return undefined
  },
  describe: () => 'defending player plays with hand revealed while source remains on battlefield',
})

// ---------------------------------------------------------------------------
// 39. Chaos Moon (#77): Count all permanents; odd -> red creatures +1/+1 &
//     tapping Mountain adds extra {R} until EOT; even -> red creatures -1/-1 &
//     tapping Mountain produces {C} instead until EOT.
// ---------------------------------------------------------------------------
const p64eChaosMoon = defineOp({
  op: 'p64eChaosMoon',
  fields: {},
  execute(ctx) {
    const totalPermanents = ctx.seats.reduce((sum, s) => sum + (s.isEliminated ? 0 : (s.battlefieldCards ?? []).length), 0)
    const isOdd = totalPermanents % 2 === 1
    const mode = isOdd ? 'odd' : 'even'
    setChaosMoonModeThisTurn(ctx.turnState, mode)
    const delta = isOdd ? 1 : -1
    const redCreatureIds = []
    for (const s of ctx.seats) {
      if (s.isEliminated) continue
      for (const p of s.battlefieldCards ?? []) {
        const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (isCreature(p, ch) && (ch.colors ?? []).includes('R')) {
          redCreatureIds.push(p.id)
        }
      }
    }
    if (redCreatureIds.length > 0) {
      pushContinuous(ctx, {
        sourceCardId: ctx.stackObject.sourceCardId,
        controllerSeatId: ctx.stackObject.controllerSeatId,
        duration: 'endOfTurn',
        affectedCardIds: redCreatureIds,
        layer: 'powerToughnessModify',
        operation: { type: 'modifyPowerToughness', power: delta, toughness: delta },
      })
    }
    return undefined
  },
  describe: () => 'Chaos Moon count permanents and apply odd/even P/T and Mountain mana rules until EOT',
})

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

export const LAYERS_BINDINGS_AND_REVEAL_OPS = [
  p64eChaosMoon,
  p64eTaskmasterCopy,
  p64fBloodthirstyAdversaryResolve,
  p64fTwilightDivinerCopy,
  p65aMimeoplasmEntry,
  p65dWinterEndStep,
  p65eDimensionalBreach,
  p65eDimensionalBreachUpkeep,
  p65eResplendentMarshal,
  p65fBindDifferentPlayers,
  p65fSetBitterFeudPlayers,
  stromgaldSpyRevealHand,
]
