// Comprehensive Rules domain effect operations: counters.

import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getCreatureTypes,
  hasEveryCreatureType,
  isCreature,
} from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { adjustPermanentCounterForRules, exilePermanentForRules, getRuntimeArray } from '../../../rules-state.mjs'
import { replacedCounterAmount } from '../../../rules-state/counter-replacements.mjs'
import { counterAddedEvent } from '../../counter-helpers.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import {
  adjustPermanentCounter,
  getCounterAmount,
  getPermanentCounterTypes,
  getPlayerCounterTypes,
} from '../../../rules-state/rules-counters.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { BINDING_NAME, OBJECT_SET, resolveObjects } from '../../refs.mjs'
import { integer, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  defineAdaptedOp,
  getTargetCardsFromStack,
  liveSeatsInTurnOrder,
  selectedIdsFromAnswer,
  STOP_VALUE,
  typeHead,
} from './op-context-helpers.mjs'
import { addP65eCounter, createP64fTokens, findGraveyardCard, syncCounts } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// ---------------------------------------------------------------------------
// 53. Oversimplify (#68): exile all creatures; each player creates 0/0 GU Fractal + +1/+1 counters = exiled total power
// ---------------------------------------------------------------------------
export const FRACTAL_TOKEN = {
  name: 'Fractal',
  typeLine: 'Token Creature — Fractal',
  power: 0,
  toughness: 0,
  colors: ['G', 'U'],
  keywords: [],
}

const INDOMINUS_KEYWORDS = [
  'Flying', 'First strike', 'Double strike', 'Deathtouch', 'Hexproof', 'Haste',
  'Indestructible', 'Lifelink', 'Menace', 'Reach', 'Trample', 'Vigilance',
]

const p64fMoveAnyNumberCounters = defineAdaptedOp({
  op: 'p64fMoveAnyNumberCounters',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const fromId = ctx.stackObject?.targetCardId ?? ctx.stackObject?.targets?.[0]?.cardId
    const toId = ctx.stackObject?.secondTargetCardId ?? ctx.stackObject?.targets?.[1]?.cardId
    if (!fromId || !toId || fromId === toId) return undefined
    const fromFound = findBattlefieldCard(ctx.seats, fromId)
    const toFound = findBattlefieldCard(ctx.seats, toId)
    if (!fromFound || !toFound) return undefined

    let state = resume.state ? { ...resume.state } : null
    if (!state) {
      const kinds = getPermanentCounterTypes(fromFound.card)
        .map((type) => ({ type, max: getCounterAmount(fromFound.card, type) }))
        .filter((e) => e.max > 0)
      if (kinds.length === 0) return undefined
      state = { kinds, idx: 0 }
    } else if (resume.stage === 'amountChosen') {
      const entry = state.kinds[state.idx]
      const amt = Math.max(0, Math.min(entry.max, Number(resume.answer?.value ?? resume.answer?.number ?? 0)))
      if (amt > 0) {
        adjustPermanentCounterForRules(fromFound.seat, fromFound.card, entry.type, -amt, ctx.events, ctx.turnState)
        adjustPermanentCounterForRules(toFound.seat, toFound.card, entry.type, amt, ctx.events, ctx.turnState)
      }
      state.idx += 1
    }

    if (state.idx < state.kinds.length) {
      const entry = state.kinds[state.idx]
      return {
        suspend: {
          stage: 'amountChosen',
          state,
          decision: {
            kind: 'chooseNumber',
            chooserSeatId: controller.id,
            prompt: `Resourceful Defense: how many ${entry.type} counters to move from ${fromFound.card.name} to ${toFound.card.name} (0–${entry.max})?`,
            min: 0,
            max: entry.max,
          },
        },
      }
    }
    return undefined
  },
  describe: () => 'move any number of counters of each kind from first target permanent to second',
})

const p64fMoveOneCounter = defineAdaptedOp({
  op: 'p64fMoveOneCounter',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const fromId = ctx.stackObject?.targetCardId ?? ctx.stackObject?.targets?.[0]?.cardId
    const toId = ctx.stackObject?.secondTargetCardId ?? ctx.stackObject?.targets?.[1]?.cardId
    if (!fromId || !toId) return undefined
    const fromFound = findBattlefieldCard(ctx.seats, fromId)
    const toFound = findBattlefieldCard(ctx.seats, toId)
    if (!fromFound || !toFound) return undefined
    const kinds = getPermanentCounterTypes(fromFound.card).filter((t) => getCounterAmount(fromFound.card, t) > 0)
    if (kinds.length === 0) return undefined

    let chosenKind = kinds[0]
    if (kinds.length > 1) {
      if (resume.stage !== 'kindChosen') {
        return {
          suspend: {
            stage: 'kindChosen',
            decision: {
              kind: 'chooseOption',
              chooserSeatId: controller.id,
              prompt: `Choose a counter kind to move from ${fromFound.card.name} onto ${toFound.card.name}.`,
              options: kinds.map((k) => ({ value: k, label: k })),
            },
          },
        }
      }
      if (typeof resume.answer?.value === 'string' && kinds.includes(resume.answer.value)) {
        chosenKind = resume.answer.value
      }
    }
    adjustPermanentCounterForRules(fromFound.seat, fromFound.card, chosenKind, -1, ctx.events, ctx.turnState)
    adjustPermanentCounterForRules(toFound.seat, toFound.card, chosenKind, 1, ctx.events, ctx.turnState)
    return undefined
  },
  describe: () => 'move a counter of chosen kind from first target permanent onto second',
})

const p64fOversimplify = defineAdaptedOp({
  op: 'p64fOversimplify',
  fields: {},
  execute(ctx) {
    const ordered = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, ctx.stackObject.controllerSeatId)
    const creatures = []
    for (const seat of ordered) {
      for (const card of seat.battlefieldCards ?? []) {
        const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(card, chars)) continue
        const pwr = Math.max(0, Number.isSafeInteger(chars.power) ? chars.power : 0)
        creatures.push({ card, seatId: seat.id, power: pwr })
      }
    }
    const exiledPowerBySeat = new Map()
    for (const { card, seatId, power } of creatures) {
      const res = exilePermanentForRules(ctx.seats, ctx.turnState, card.id)
      if (res) {
        if (res.event) ctx.events.push(res.event)
        exiledPowerBySeat.set(seatId, (exiledPowerBySeat.get(seatId) ?? 0) + power)
      }
    }
    for (const seat of ordered) {
      const totalPwr = exiledPowerBySeat.get(seat.id) ?? 0
      createP64fTokens(ctx, seat, FRACTAL_TOKEN, 1, totalPwr > 0 ? { plusOneCounters: totalPwr } : {})
    }
    return undefined
  },
  describe: () => 'exile all creatures and give each player a 0/0 Fractal with +1/+1 counters equal to exiled total power',
})

// ---------------------------------------------------------------------------
// 45. Resourceful Defense (#13): put LKI counters on target & move any number of counters
// ---------------------------------------------------------------------------
const p64fPutLeavingCountersOnTarget = defineAdaptedOp({
  op: 'p64fPutLeavingCountersOnTarget',
  fields: {
    countersFrom: BINDING_NAME,
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const counts = ctx.bindings?.[step.countersFrom]?.value
    if (!counts || typeof counts !== 'object') return undefined
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      for (const [counterType, amt] of Object.entries(counts)) {
        if (Number.isSafeInteger(amt) && amt > 0) {
          adjustPermanentCounterForRules(seat, card, counterType, amt, ctx.events, ctx.turnState)
        }
      }
    }
    return undefined
  },
  describe: () => 'put last-known counters from leaving permanent onto target permanent',
})

// ============================================================================
// #27 All Hallow's Eve: Exile self with N counters as it resolves.
// ============================================================================
const p65aExileSelfWithCounters = defineOp({
  op: 'p65aExileSelfWithCounters',
  fields: {
    counter: string({ maxLength: 40 }),
    amount: integer({ min: 1, max: 20 }),
  },
  execute(ctx, step) {
    if (ctx.stackObject && ctx.stackObject.kind === 'spell' && ctx.stackObject.spellCopy !== true) {
      ctx.stackObject.exileAsResolves = { counter: step.counter, amount: step.amount }
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 8. Etched Slith (#13): optionally remove a counter from target permanent or opponent
// ---------------------------------------------------------------------------
const p65dRemoveCounterFromPermanentOrOpponent = defineOp({
  op: 'p65dRemoveCounterFromPermanentOrOpponent',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const target = (ctx.stackObject?.targets ?? [])[0]
    if (!target) return undefined
    const controllerSeatId = ctx.stackObject.controllerSeatId
    if (typeof target.cardId === 'string') {
      const found = findBattlefieldCard(ctx.seats, target.cardId)
      if (!found) return undefined
      const kinds = getPermanentCounterTypes(found.card).filter((k) => getCounterAmount(found.card, k) > 0)
      if (kinds.length === 0) return undefined
      if (resume.state) {
        const kind = resume.answer?.value
        if (kind && kind !== STOP_VALUE && getCounterAmount(found.card, kind) > 0) {
          adjustPermanentCounterForRules(found.seat, found.card, kind, -1, ctx.events, ctx.turnState)
        }
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: `Remove a counter from ${found.card.name}, or decline.`,
          options: [
            ...kinds.map((k) => ({ value: k, label: `Remove a ${k} counter` })),
            { value: STOP_VALUE, label: 'Decline' },
          ],
        },
        state: { mode: 'permanent' },
      }
    }
    if (Number.isSafeInteger(target.seatId)) {
      const seat = ctx.seats.find((s) => s.id === target.seatId && !s.isEliminated)
      if (!seat) return undefined
      const kinds = getPlayerCounterTypes(seat).filter((k) => getCounterAmount(seat, k) > 0)
      if (kinds.length === 0) return undefined
      if (resume.state) {
        const kind = resume.answer?.value
        if (kind && kind !== STOP_VALUE && getCounterAmount(seat, kind) > 0) {
          adjustPermanentCounter(seat, kind, -1)
          ctx.events.push({ type: 'counter-removed', seatId: seat.id, counterType: kind, amount: 1 })
        }
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: `Remove a counter from ${seat.name ?? `Player ${seat.id}`}, or decline.`,
          options: [
            ...kinds.map((k) => ({ value: k, label: `Remove a ${k} counter` })),
            { value: STOP_VALUE, label: 'Decline' },
          ],
        },
        state: { mode: 'player' },
      }
    }
    return undefined
  },
  describe: () => 'optionally remove a counter from target permanent or opponent',
})

// ---------------------------------------------------------------------------
// 49. Soul Exchange (#79): return target creature from GY to BF; +2/+2 counter if exiled creature was Thrull
// ---------------------------------------------------------------------------
const p65dSoulExchangeReturn = defineOp({
  op: 'p65dSoulExchangeReturn',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const targetId = getTargetCardsFromStack(ctx)[0]
    if (!controller || !targetId) return undefined
    const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === targetId)
    if (idx < 0) return undefined
    const [card] = controller.graveyardCards.splice(idx, 1)
    controller.graveyardCount = controller.graveyardCards.length
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'graveyard')
    const placed = findBattlefieldCard(ctx.seats, card.id)
    if (!placed) return undefined
    const paidEntry = (ctx.stackObject?.paidCosts ?? []).find((e) => e?.kind === 'exilePermanent' && Array.isArray(e.cards) && e.cards.length > 0)
    const exiledCard = paidEntry?.cards?.[0]
    const lki = exiledCard
      ? (ctx.turnState?.lastKnownInformation ?? []).findLast((entry) => entry?.cardId === exiledCard.id)
      : null
    const exiledBase = lki?.card ?? exiledCard
    const exiledCh = exiledCard
      ? ((typeof exiledCard.type_line === 'string' || exiledCard.allCreatureTypes === true || Array.isArray(exiledCard.keywords))
        ? {
          typeLine: exiledCard.type_line ?? lki?.characteristics?.typeLine,
          keywords: exiledCard.keywords ?? lki?.characteristics?.keywords,
          allCreatureTypes: exiledCard.allCreatureTypes === true || lki?.characteristics?.allCreatureTypes === true,
          creatureTypesReplaced: exiledCard.creatureTypesReplaced === true || lki?.characteristics?.creatureTypesReplaced === true,
        }
        : (lki?.characteristics ?? deriveCardCharacteristics(exiledBase, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
      : null
    const wasThrull = exiledBase && (
      hasEveryCreatureType(exiledBase, exiledCh)
      || getCreatureTypes(exiledBase, exiledCh).some((t) => t.toLowerCase() === 'thrull')
    )
    if (wasThrull) {
      adjustPermanentCounterForRules(placed.seat, placed.card, '+2/+2', 1, ctx.events, ctx.turnState)
    }
    return undefined
  },
  describe: () => 'return target graveyard creature to battlefield with a +2/+2 counter if exiled cost creature was a Thrull',
})

// ---------------------------------------------------------------------------
// 52. The War in Heaven (#82 Ch III): return targeted GY creatures with necrodermis counter + artifact type
// ---------------------------------------------------------------------------
const p65dWarInHeavenCh3 = defineOp({
  op: 'p65dWarInHeavenCh3',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const targetIds = getTargetCardsFromStack(ctx)
    for (const id of targetIds) {
      const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === id)
      if (idx < 0) continue
      const [card] = controller.graveyardCards.splice(idx, 1)
      controller.graveyardCount = controller.graveyardCards.length
      putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'graveyard')
      const placed = findBattlefieldCard(ctx.seats, card.id)
      if (!placed) continue
      adjustPermanentCounterForRules(placed.seat, placed.card, 'necrodermis', 1, ctx.events, ctx.turnState)
      const ts = ctx.turnState.nextEffectTimestamp ?? 1
      ctx.turnState.nextEffectTimestamp = ts + 1
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({
        id: randomUUID(),
        sourceCardId: ctx.stackObject.sourceCardId,
        controllerSeatId: controller.id,
        targetCardId: placed.card.id,
        targetBattlefieldExits: placed.card.battlefieldExits ?? 0,
        layer: 'type',
        operation: { type: 'addType', cardType: 'Artifact' },
        duration: 'permanent',
        timestamp: ts,
      })
    }
    return undefined
  },
  describe: () => 'return targeted graveyard creatures with necrodermis counters as artifacts in addition to other types',
})

// ---------------------------------------------------------------------------
// 32. Yuna, Grand Summoner (#50): put LKI counter count of +1/+1 counters on target creature
// ---------------------------------------------------------------------------
const p65dYunaPutLkiCounters = defineOp({
  op: 'p65dYunaPutLkiCounters',
  fields: {
    target: OBJECT_SET,
  },
  execute(ctx, step) {
    const count = Number.isSafeInteger(ctx.stackObject?.eventCounterCount) ? ctx.stackObject.eventCounterCount : 0
    if (count <= 0) return undefined
    const targets = resolveObjects(ctx, step.target)
    for (const entry of targets) {
      adjustPermanentCounterForRules(entry.seat, entry.card, '+1/+1', count, ctx.events, ctx.turnState)
    }
    return undefined
  },
  describe: () => 'put +1/+1 counters equal to total counters on the dying permanent onto target creature',
})

// ============================================================================
// #35 Descent into Madness:
//     Put a despair counter on this enchantment, then each player exiles X
//     permanents they control and/or cards from their hand, where X is the number
//     of despair counters on this enchantment.
// ============================================================================
const p65eDescentIntoMadness = defineOp({
  op: 'p65eDescentIntoMadness',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    let x = resume?.state?.x
    let seatOrder = resume?.state?.seatOrder
    let idx = resume?.state?.idx ?? 0
    let pendingSelections = resume?.state?.pendingSelections ? { ...resume.state.pendingSelections } : {}

    if (!resume?.state) {
      const sourceEntry = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
      if (sourceEntry) {
        addP65eCounter(ctx, sourceEntry.card.id, 'despair', 1)
        x = getCounterAmount(sourceEntry.card, 'despair')
      } else {
        x = 0
      }
      if (x <= 0) return undefined
      const activeSeats = (ctx.seats ?? []).filter((s) => !s.isEliminated)
      const activeIdx = Math.max(0, activeSeats.findIndex((s) => s.id === ctx.turnState.activeSeatId))
      seatOrder = [...activeSeats.slice(activeIdx), ...activeSeats.slice(0, activeIdx)].map((s) => s.id)
      idx = 0
    } else {
      const currentSeatId = seatOrder[idx]
      pendingSelections[currentSeatId] = selectedIdsFromAnswer(resume.answer)
      idx += 1
    }

    while (idx < seatOrder.length) {
      const seatId = seatOrder[idx]
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      if (!seat) { idx += 1; continue }
      const options = [
        ...(seat.battlefieldCards ?? []).filter((c) => c.isPhasedOut !== true).map((c) => ({ id: c.id, name: `${c.name} (battlefield)`, seatId: seat.id })),
        ...(seat.handCards ?? []).map((c) => ({ id: c.id, name: `${c.name} (hand)`, seatId: seat.id })),
      ]
      const required = Math.min(x, options.length)
      if (required === 0) {
        pendingSelections[seatId] = []
        idx += 1
        continue
      }
      if (required === options.length) {
        pendingSelections[seatId] = options.map((o) => o.id)
        idx += 1
        continue
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: `Descent into Madness: Choose ${required} permanent(s) you control and/or card(s) from your hand to exile.`,
          min: required,
          max: required,
          options,
        },
        state: { x, seatOrder, idx, pendingSelections },
      }
    }

    // Simultaneously exile all chosen permanents and hand cards.
    for (const seatId of seatOrder) {
      const seat = ctx.seats.find((s) => s.id === seatId)
      if (!seat) continue
      for (const id of pendingSelections[seatId] ?? []) {
        if ((seat.battlefieldCards ?? []).some((c) => c.id === id)) {
          exilePermanentForRules(ctx.seats, ctx.turnState, id)
          ctx.events.push({ type: 'permanent-exiled', seatId: seat.id, cardId: id })
        } else if ((seat.handCards ?? []).some((c) => c.id === id)) {
          const moved = moveCardToExile(ctx.seats, { id, sourceZone: 'hand', sourceSeatId: seat.id, targetSeatId: seat.id })
          if (moved.ok) ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: id, fromZone: 'hand' })
        }
      }
      syncCounts(seat)
    }
    return undefined
  },
  describe: () => 'add despair counter and have each player exile X permanents and/or hand cards',
})

// ============================================================================
// #18 Immortal Obligation:
//     Return target creature card from an opponent's graveyard to the battlefield
//     under their control with a duty counter on it. For as long as that creature
//     has a duty counter on it, it is goaded, can't attack you or a permanent you
//     control, and can't block creatures you control.
// ============================================================================
const p65eImmortalObligation = defineOp({
  op: 'p65eImmortalObligation',
  fields: { card: string({ maxLength: 80 }) },
  execute(ctx, step) {
    const found = findGraveyardCard(ctx.seats, step.card)
    if (!found || !/\bCreature\b/i.test(typeHead(found.card))) return undefined
    const [creatureCard] = found.seat.graveyardCards.splice(found.index, 1)
    syncCounts(found.seat)
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, found.seat, creatureCard, ctx.events, 'graveyard')
    const entered = findBattlefieldCard(ctx.seats, creatureCard.id)
    if (entered) {
      addP65eCounter(ctx, entered.card.id, 'duty', 1)
      entered.card.p65eImmortalObligationSeatId = ctx.stackObject.controllerSeatId
    }
    return undefined
  },
  describe: () => 'return opponent graveyard creature with duty counter and obligation lock',
})

// ============================================================================
// #72 Indominus Rex, Alpha:
//     As Indominus Rex enters, discard any number of creature cards. It enters
//     with a keyword counter for each of the 12 keywords present among discarded cards.
// ============================================================================
const p65eIndominusRexEntry = defineOp({
  op: 'p65eIndominusRexEntry',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const handCreatures = (you.handCards ?? []).filter((c) => /\bCreature\b/i.test(typeHead(c)))
    if (!resume?.state) {
      if (handCreatures.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: 'Indominus Rex, Alpha: Choose any number of creature cards from your hand to discard.',
          min: 0,
          max: handCreatures.length,
          options: handCreatures.map((c) => ({ id: c.id, name: c.name, seatId: you.id })),
        },
        state: { phase: 'discard' },
      }
    }
    const chosenIds = selectedIdsFromAnswer(resume.answer)
    const gainedKeywords = new Set()
    for (const id of chosenIds) {
      const idx = (you.handCards ?? []).findIndex((c) => c.id === id && /\bCreature\b/i.test(typeHead(c)))
      if (idx < 0) continue
      const [card] = you.handCards.splice(idx, 1)
      const kwList = Array.isArray(card.keywords) ? card.keywords : []
      const oracle = String(card.oracle_text ?? '')
      for (const kw of INDOMINUS_KEYWORDS) {
        const lower = kw.toLowerCase()
        if (kwList.some((k) => String(k).toLowerCase() === lower)
          || new RegExp(`(?:^|\\n|,\\s*)${kw}(?:\\b|$)`, 'i').test(oracle)) {
          gainedKeywords.add(lower)
        }
      }
      putCardIntoGraveyard(you, card, { from: 'hand', seats: ctx.seats, turnState: ctx.turnState })
      ctx.events.push({ type: 'card-discarded', seatId: you.id, cardId: card.id, cardName: card.name })
    }
    syncCounts(you)
    if (gainedKeywords.size > 0) {
      if (ctx.stackObject?.kind === 'spell') {
        ctx.stackObject.selfCastEntryCounters = [
          ...(ctx.stackObject.selfCastEntryCounters ?? []),
          ...[...gainedKeywords].map((kw) => ({ counterType: kw, amount: 1 })),
        ]
      } else {
        const enteringEntry = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
        const entering = enteringEntry?.card ?? ctx.enteringCard
        const enteringSeat = enteringEntry?.seat ?? you
        if (entering) {
          for (const kw of gainedKeywords) {
            const placed = replacedCounterAmount(
              ctx.seats, ctx.turnState, enteringSeat, entering, kw, 1,
              { putterSeatId: enteringSeat.id },
            ).amount
            if (placed > 0) {
              adjustPermanentCounter(entering, kw, placed)
              ctx.events.push(counterAddedEvent({
                cardId: entering.id,
                seatId: enteringSeat.id,
                counterType: kw,
                amount: placed,
              }, enteringSeat.id))
            }
          }
        }
      }
    }
    return undefined
  },
  describe: () => 'discard any number of creature cards on entry and enter with matching keyword counters',
})

export const COUNTERS_MOVE_AND_LKI_OPS = [
  p64fMoveAnyNumberCounters,
  p64fMoveOneCounter,
  p64fOversimplify,
  p64fPutLeavingCountersOnTarget,
  p65aExileSelfWithCounters,
  p65dRemoveCounterFromPermanentOrOpponent,
  p65dSoulExchangeReturn,
  p65dWarInHeavenCh3,
  p65dYunaPutLkiCounters,
  p65eDescentIntoMadness,
  p65eImmortalObligation,
  p65eIndominusRexEntry,
]
