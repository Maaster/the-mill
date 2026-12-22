// Comprehensive Rules domain effect operations: tokens-creation.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { canAuraEnchantCreature, putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import {
  adjustPermanentCounterForRules,
  destroyPermanentForRules,
  exilePermanentForRules,
} from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import {
  adjustPermanentCounter,
  getCounterAmount,
  getPermanentCounterTypes,
} from '../../../rules-state/rules-counters.mjs'
import { createTokensForRules } from '../../../rules-state/rules-tokens.mjs'
import { registerCraftyCutpurseThisTurn } from '../../domains/layers-and-text.mjs'
import { BINDING_NAME } from '../../refs.mjs'
import { optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { apnapSeats, defineAdaptedOp, readBoundCardIds, seatTotalMana } from './op-context-helpers.mjs'
import {
  applyTreasureConversionEffects,
  createCustomTokens,
  createP65eTokens,
  findCardInAnyZone,
  findExileCard,
  syncCounts,
} from './op-zone-helpers.mjs'

function attachReturnedStormHeraldAura(ctx, controller, aura, host) {
  const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === aura.id)
  if (idx < 0) return
  controller.graveyardCards.splice(idx, 1)
  controller.graveyardCount = controller.graveyardCards.length
  const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, aura, ctx.events, 'graveyard')
  if (!entered.ok || !entered.entered) return
  aura.attachedToCardId = host.id
  aura.exileIfWouldLeaveBattlefield = true
  aura.exileAtNextEndStepTurnNumber = ctx.turnState.turnNumber + (ctx.turnState.step === 'endStep' ? 1 : 0)
  aura.exileAtNextEndStepSeatId = controller.id
  ctx.events.push({ type: 'aura-attached', cardId: aura.id, seatId: controller.id, targetCardId: host.id })
}

const ELDRAZI_SPAWN_TOKEN = {
  name: 'Eldrazi Spawn',
  typeLine: 'Token Creature — Eldrazi Spawn',
  power: 0,
  toughness: 1,
  colors: [],
  keywords: [],
  oracleText: 'Sacrifice this creature: Add {C}.',
}

function isPermanentCard_2(card) {
  const head = String(card?.type_line ?? '').split('//', 1)[0]
  return /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(head)
}

// ---------------------------------------------------------------------------
// 12. Liege of the Hollows (#19): Each player (APNAP) may pay any amount of
//     mana. Then each player creates that many 1/1 green Squirrel tokens.
// ---------------------------------------------------------------------------
const SQUIRREL_1_1_G = {
  name: 'Squirrel',
  typeLine: 'Token Creature — Squirrel',
  power: 1,
  toughness: 1,
  colors: ['G'],
  keywords: [],
}

// ---------------------------------------------------------------------------
// 5. Kodama of the East Tree (#44): put permanent card with MV <= entering MV from hand
// ---------------------------------------------------------------------------
const p64fKodamaPutFromHand = defineAdaptedOp({
  op: 'p64fKodamaPutFromHand',
  decides: true,
  fields: {
    entering: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const enteringId = readBoundCardIds(ctx, step.entering)[0]
    if (!enteringId) return undefined

    let maxMv = 0
    const live = findBattlefieldCard(ctx.seats, enteringId)
    if (live) {
      maxMv = Number.isSafeInteger(live.card.cmc) ? Math.max(0, live.card.cmc) : 0
    } else {
      const lki = (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e.cardId === enteringId)
      maxMv = Number.isSafeInteger(lki?.card?.cmc) ? Math.max(0, lki.card.cmc) : 0
    }

    const candidates = (controller.handCards ?? []).filter((c) =>
      isPermanentCard_2(c) && (Number.isSafeInteger(c.cmc) ? c.cmc : 0) <= maxMv)
    if (candidates.length === 0) return undefined

    if (resume.stage !== 'chosen') {
      return {
        suspend: {
          stage: 'chosen',
          decision: {
            kind: 'chooseCards',
            chooserSeatId: controller.id,
            prompt: `Kodama of the East Tree: you may put a permanent card with mana value ${maxMv} or less from your hand onto the battlefield.`,
            min: 0,
            max: 1,
            cards: candidates.map((c) => ({ cardId: c.id, name: c.name, typeLine: c.type_line, zone: 'hand', ownerSeatId: controller.id })),
            optional: true,
          },
        },
      }
    }

    const pickedIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
    if (pickedIds.length > 0) {
      const idx = (controller.handCards ?? []).findIndex((c) => c.id === pickedIds[0])
      if (idx !== -1) {
        const [card] = controller.handCards.splice(idx, 1)
        controller.handCount = controller.handCards.length
        const beforeLen = ctx.events.length
        const srcFound = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
        const srcExits = srcFound?.card?.battlefieldExits ?? 0
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'hand')
        for (const ev of ctx.events.slice(beforeLen)) {
          if (ev?.type === 'permanent-entered' && ev.cardId === card.id) {
            ev.enteredByKodamaSourceId = ctx.stackObject.sourceCardId
            ev.enteredByKodamaSourceExits = srcExits
          }
        }
      }
    }
    return undefined
  },
  describe: () => 'Kodama of the East Tree optional put permanent from hand',
})

// ============================================================================
// #58 Fertile Imagination: Choose a card type. Target opponent reveals their
//     hand. Create two 1/1 green Saproling creature tokens for each card of
//     the chosen type revealed this way.
// ============================================================================
// ---------------------------------------------------------------------------
// 15. Animal Friend (#66): create 1/1 Squirrel token + +1/+1 counter per Aura/Equipment attached
//     to attacking creature other than the granting Animal Friend Aura
// ---------------------------------------------------------------------------
const p65bAnimalFriendSquirrel = defineOp({
  op: 'p65bAnimalFriendSquirrel',
  fields: {
    excludeAuraId: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const attackerId = ctx.stackObject.sourceCardId
    const excludeId = step.excludeAuraId ?? ctx.stackObject.grantingAuraCardId ?? ctx.stackObject.grantedByCardId ?? null
    let attachments = 0
    for (const s of ctx.seats ?? []) {
      if (s.isEliminated) continue
      for (const perm of s.battlefieldCards ?? []) {
        if (perm.attachedToCardId !== attackerId) continue
        if (excludeId && perm.id === excludeId) continue
        const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (/\b(?:Aura|Equipment)\b/i.test(String(ch?.typeLine ?? perm.type_line ?? ''))) {
          attachments += 1
        }
      }
    }
    const before = new Set((ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId)?.battlefieldCards ?? []).map((c) => c.id))
    createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
      tokenName: 'Squirrel',
      tokenDefinition: {
        name: 'Squirrel',
        typeLine: 'Token Creature — Squirrel',
        power: 1,
        toughness: 1,
        colors: ['G'],
        keywords: [],
      },
    }, ctx.events, () => ({ baseCount: 1, count: 1 }))
    if (attachments > 0) {
      const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId)
      const created = (controller?.battlefieldCards ?? []).filter((c) => !before.has(c.id))
      for (const tok of created) {
        adjustPermanentCounterForRules(ctx.seats, ctx.turnState, tok, '+1/+1', attachments, ctx.events)
      }
    }
    return undefined
  },
  describe: () => 'create a 1/1 Squirrel token and put +1/+1 counters on it for other Auras and Equipment',
})

// ============================================================================
// 18. p65cBendOrBreak — Bend or Break: each player splits nontoken lands into
//     two piles, chooses an opponent who picks one pile; destroy chosen, tap rest
// ============================================================================
const p65cBendOrBreak = defineOp({
  op: 'p65cBendOrBreak',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const alive = ctx.seats.filter((s) => !s.isEliminated)
    const activeIdx = Math.max(0, alive.findIndex((s) => s.id === ctx.stackObject.controllerSeatId))
    const order = [...alive.slice(activeIdx), ...alive.slice(0, activeIdx)].map((s) => s.id)
    const state = resume.state ?? {
      order,
      playerIdx: 0,
      phase: 'split',
      currentPile1: [],
      piles: {}, // seatId -> { pile1: [], pile2: [], chosenOppSeatId, chosenPile }
    }

    const landsOf = (seatId) => {
      const seat = ctx.seats.find((s) => s.id === seatId)
      return (seat?.battlefieldCards ?? []).filter((c) => {
        if (c.isToken === true) return false
        const chars = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return /\bLand\b/i.test(String(chars?.typeLine ?? c.type_line ?? '').split(/\s+[—-]\s+/, 1)[0])
      })
    }

    if (resume.state) {
      const sid = state.order[state.playerIdx]
      const val = resume.answer?.value
      if (state.phase === 'split') {
        if (val === '__done__') {
          const allIds = landsOf(sid).map((c) => c.id)
          const pile1 = state.currentPile1.filter((id) => allIds.includes(id))
          const pile2 = allIds.filter((id) => !pile1.includes(id))
          state.piles[sid] = { pile1, pile2 }
          state.currentPile1 = []
          const opps = alive.filter((s) => s.id !== sid)
          if (opps.length === 1) {
            state.piles[sid].chosenOppSeatId = opps[0].id
            state.phase = 'oppPick'
          } else if (opps.length > 1) {
            state.phase = 'pickOpp'
          } else {
            state.playerIdx += 1
          }
        } else if (typeof val === 'string') {
          if (!state.currentPile1.includes(val)) state.currentPile1.push(val)
        }
      } else if (state.phase === 'pickOpp') {
        state.piles[sid].chosenOppSeatId = Number(val)
        state.phase = 'oppPick'
      } else if (state.phase === 'oppPick') {
        state.piles[sid].chosenPile = val === 'pile-two' ? 'pile-two' : 'pile-one'
        state.playerIdx += 1
        state.phase = 'split'
      }
    }

    while (state.playerIdx < state.order.length) {
      const sid = state.order[state.playerIdx]
      const seat = ctx.seats.find((s) => s.id === sid)
      const lands = landsOf(sid)
      if (state.phase === 'split') {
        if (lands.length === 0) {
          state.piles[sid] = { pile1: [], pile2: [], chosenPile: 'pile-one' }
          state.playerIdx += 1
          continue
        }
        const remaining = lands.filter((c) => !state.currentPile1.includes(c.id))
        if (remaining.length === 0) {
          state.piles[sid] = { pile1: [...state.currentPile1], pile2: [] }
          state.currentPile1 = []
          const opps = alive.filter((s) => s.id !== sid)
          state.piles[sid].chosenOppSeatId = opps[0]?.id
          state.phase = opps.length > 1 ? 'pickOpp' : 'oppPick'
          continue
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: sid,
            prompt: `Bend or Break: add a land to Pile 1 (${state.currentPile1.length} in Pile 1, ${remaining.length} in Pile 2) or finish split.`,
            options: [
              ...remaining.map((c) => ({ value: c.id, label: `Add ${c.name} to Pile 1` })),
              { value: '__done__', label: 'Finish split' },
            ],
          },
          state,
        }
      }
      if (state.phase === 'pickOpp') {
        const opps = alive.filter((s) => s.id !== sid)
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: sid,
            prompt: 'Bend or Break: choose an opponent to choose one of your land piles.',
            options: opps.map((o) => ({ value: String(o.id), label: o.name ?? `Player ${o.id}` })),
          },
          state,
        }
      }
      if (state.phase === 'oppPick') {
        const entry = state.piles[sid]
        const oppId = entry.chosenOppSeatId ?? alive.find((s) => s.id !== sid)?.id
        if (!oppId) {
          state.playerIdx += 1
          state.phase = 'split'
          continue
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: oppId,
            prompt: `Bend or Break: choose which of ${seat?.name ?? `Player ${sid}`}'s piles to destroy.`,
            options: [
              { value: 'pile-one', label: `Pile 1 (${entry.pile1.length} lands)` },
              { value: 'pile-two', label: `Pile 2 (${entry.pile2.length} lands)` },
            ],
          },
          state,
        }
      }
    }

    // Resolve all piles: destroy chosen piles, tap other piles
    const toDestroy = []
    const toTap = []
    for (const entry of Object.values(state.piles)) {
      const destroyPile = entry.chosenPile === 'pile-two' ? entry.pile2 : entry.pile1
      const tapPile = entry.chosenPile === 'pile-two' ? entry.pile1 : entry.pile2
      toDestroy.push(...destroyPile)
      toTap.push(...tapPile)
    }
    for (const cid of toDestroy) destroyPermanentForRules(ctx.seats, ctx.turnState, cid, ctx.events)
    for (const cid of toTap) {
      const found = findBattlefieldCard(ctx.seats, cid)
      if (found && found.card.rotation !== 90) {
        found.card.rotation = 90
        ctx.events.push({ type: 'permanent-became-tapped', cardId: found.card.id, seatId: found.seat.id })
      }
    }
    return undefined
  },
  describe: () => 'each player splits nontoken lands into two piles; chosen piles destroyed, others tapped',
})

// ============================================================================
// 3. p65cCraftyCutpurseRegister — Crafty Cutpurse ETB
// ============================================================================
const p65cCraftyCutpurseRegister = defineOp({
  op: 'p65cCraftyCutpurseRegister',
  fields: {},
  execute(ctx) {
    registerCraftyCutpurseThisTurn(ctx.turnState, ctx.stackObject.controllerSeatId, ctx.stackObject.sourceCardId)
    return undefined
  },
  describe: () => 'steal opponent token creation this turn',
})

// ============================================================================
// 2. p65cExoticPetsCounters — Exotic Pets: for each kind of counter among
//    creatures you control, put a counter of that kind on either created Fish
// ============================================================================
const p65cExoticPetsCounters = defineOp({
  op: 'p65cExoticPetsCounters',
  decides: true,
  fields: { tokensFrom: BINDING_NAME },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const boundTokens = [ctx.bindings?.[step.tokensFrom]].flat().filter((e) => typeof e?.cardId === 'string')
    const liveTokens = boundTokens
      .map((e) => findBattlefieldCard(ctx.seats, e.cardId)?.card)
      .filter(Boolean)
    if (liveTokens.length === 0) return undefined

    const state = resume.state ?? (() => {
      const kinds = new Set()
      for (const perm of controller.battlefieldCards ?? []) {
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(perm, chars)) continue
        for (const kind of getPermanentCounterTypes(perm)) {
          if (getCounterAmount(perm, kind) > 0) kinds.add(kind)
        }
      }
      return { kinds: [...kinds], index: 0 }
    })()

    if (resume.state && typeof resume.answer?.value === 'string') {
      const targetCard = liveTokens.find((t) => t.id === resume.answer.value) ?? liveTokens[0]
      const kind = state.kinds[state.index]
      if (targetCard && kind) {
        adjustPermanentCounter(targetCard, kind, 1)
        ctx.events.push({ type: 'counter-added', cardId: targetCard.id, seatId: controller.id, counterType: kind, amount: 1 })
      }
      state.index += 1
    }

    while (state.index < state.kinds.length) {
      const kind = state.kinds[state.index]
      if (liveTokens.length === 1) {
        adjustPermanentCounter(liveTokens[0], kind, 1)
        ctx.events.push({ type: 'counter-added', cardId: liveTokens[0].id, seatId: controller.id, counterType: kind, amount: 1 })
        state.index += 1
        continue
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `Choose which Fish token gets a ${kind} counter.`,
          options: liveTokens.map((t, i) => ({ value: t.id, label: `${t.name} #${i + 1}` })),
        },
        state,
      }
    }
    return undefined
  },
  describe: () => 'put one counter of each kind among creatures you control on either created token',
})

// ============================================================================
// 14. p65cStormHerald — Storm Herald: return any number of Aura cards from your
//     graveyard attached to creatures you control; exile at next end step &
//     exile instead if they would leave the battlefield
// ============================================================================
const p65cStormHerald = defineOp({
  op: 'p65cStormHerald',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const state = resume.state ?? { phase: 'pickAura', returnedIds: [] }

    const yourCreatures = (controller.battlefieldCards ?? [])
      .map((card) => ({ card, seat: controller }))
      .filter(({ card }) => isCreature(card, deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
    if (yourCreatures.length === 0) return undefined

    if (resume.state) {
      const val = resume.answer?.value
      if (state.phase === 'pickAura') {
        if (!val || val === '__done__') return undefined
        const aura = (controller.graveyardCards ?? []).find((c) => c.id === val)
        if (!aura) return undefined
        const legalHosts = yourCreatures.filter((target) => canAuraEnchantCreature(aura, target, controller.id, ctx.seats, ctx.turnState))
        if (legalHosts.length === 0) return undefined
        if (legalHosts.length === 1) {
          attachReturnedStormHeraldAura(ctx, controller, aura, legalHosts[0].card)
          state.returnedIds.push(aura.id)
        } else {
          return {
            decision: {
              type: 'chooseOption',
              chooserSeatId: controller.id,
              prompt: `Choose a creature you control to attach ${aura.name} to.`,
              options: legalHosts.map(({ card }) => ({ value: card.id, label: card.name })),
            },
            state: { phase: 'pickHost', auraId: aura.id, returnedIds: state.returnedIds },
          }
        }
      } else if (state.phase === 'pickHost') {
        const aura = (controller.graveyardCards ?? []).find((c) => c.id === state.auraId)
        const host = yourCreatures.find(({ card }) => card.id === val)?.card
        if (aura && host) {
          attachReturnedStormHeraldAura(ctx, controller, aura, host)
          state.returnedIds.push(aura.id)
        }
        state.phase = 'pickAura'
        delete state.auraId
      }
    }

    const availableAuras = (controller.graveyardCards ?? []).filter((c) =>
      /\bAura\b/i.test(c.type_line ?? '')
      && yourCreatures.some((target) => canAuraEnchantCreature(c, target, controller.id, ctx.seats, ctx.turnState)))
    if (availableAuras.length === 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Storm Herald: choose an Aura card from your graveyard to return attached to a creature you control, or finish.',
        options: [
          ...availableAuras.map((c) => ({ value: c.id, label: c.name })),
          { value: '__done__', label: 'Done' },
        ],
      },
      state: { phase: 'pickAura', returnedIds: state.returnedIds },
    }
  },
  describe: () => 'return any number of Auras from graveyard attached to creatures you control',
})

// ============================================================================
// 19. p65cThievesAuction — Thieves' Auction: exile all nontoken permanents,
//     starting with you each player drafts one tapped onto battlefield until done
// ============================================================================
const p65cThievesAuction = defineOp({
  op: 'p65cThievesAuction',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const alive = ctx.seats.filter((s) => !s.isEliminated)
    const startIdx = Math.max(0, alive.findIndex((s) => s.id === ctx.stackObject.controllerSeatId))
    const order = [...alive.slice(startIdx), ...alive.slice(0, startIdx)].map((s) => s.id)

    let state = resume.state
    if (!state) {
      const exiledIds = []
      const allNonTokens = ctx.seats.flatMap((s) => (s.battlefieldCards ?? []).filter((c) => c.isToken !== true).map((c) => c.id))
      for (const cid of allNonTokens) {
        const res = exilePermanentForRules(ctx.seats, ctx.turnState, cid)
        if (res) {
          exiledIds.push(cid)
          ctx.events.push({ ...res.event, sourceCardId: ctx.stackObject.sourceCardId })
        }
      }
      state = { order, turnIdx: 0, remainingIds: exiledIds }
    } else {
      const chosenId = resume.answer?.value
      const pickerId = state.order[state.turnIdx % state.order.length]
      const picker = ctx.seats.find((s) => s.id === pickerId && !s.isEliminated)
      state.remainingIds = state.remainingIds.filter((id) => id !== chosenId)
      if (picker && typeof chosenId === 'string') {
        for (const seat of ctx.seats) {
          const idx = (seat.exileCards ?? []).findIndex((c) => c.id === chosenId)
          if (idx >= 0) {
            const [card] = seat.exileCards.splice(idx, 1)
            seat.exileCount = seat.exileCards.length
            const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, picker, card, ctx.events, 'exile')
            if (entered.ok && entered.entered) {
              card.rotation = 90
              // If it's an Aura, attach to first legal creature on battlefield if any
              if (/\bAura\b/i.test(card.type_line ?? '')) {
                const legalHost = ctx.seats.flatMap((s) => (s.battlefieldCards ?? []).map((p) => ({ card: p, seat: s })))
                  .find((t) => t.card.id !== card.id && canAuraEnchantCreature(card, t, picker.id, ctx.seats, ctx.turnState))
                if (legalHost) card.attachedToCardId = legalHost.card.id
              }
            }
            break
          }
        }
      }
      state.turnIdx += 1
    }

    const available = state.remainingIds
      .map((id) => findCardInAnyZone(ctx.seats, id))
      .filter((f) => f && f.zone === 'exileCards')
    if (available.length === 0) return undefined
    const pickerId = state.order[state.turnIdx % state.order.length]
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: pickerId,
        prompt: "Thieves' Auction: choose an exiled card to put onto the battlefield tapped under your control.",
        options: available.map((f) => ({ value: f.card.id, label: f.card.name })),
      },
      state: { ...state, remainingIds: available.map((f) => f.card.id) },
    }
  },
  describe: () => 'exile all nontoken permanents and draft them onto the battlefield tapped',
})

const p65eGlimpseEndStep = defineOp({
  op: 'p65eGlimpseEndStep',
  fields: { cardIdsCsv: string({ maxLength: 400 }) },
  execute(ctx, step) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const ids = step.cardIdsCsv.split(',').filter(Boolean)
    let movedToGy = 0
    for (const id of ids) {
      const found = findExileCard(ctx.seats, id)
      if (!found) continue
      const [card] = found.seat.exileCards.splice(found.index, 1)
      syncCounts(found.seat)
      putCardIntoGraveyard(you, card, { from: 'exile', seats: ctx.seats, turnState: ctx.turnState })
      movedToGy += 1
    }
    syncCounts(you)
    if (movedToGy > 0) {
      createP65eTokens(ctx, you.id, ELDRAZI_SPAWN_TOKEN, movedToGy)
    }
    return undefined
  },
  describe: () => 'put remaining exiled cards into graveyard and create Eldrazi Spawn tokens',
})

// ============================================================================
// #77 Saproling Burst:
//     Create a green Saproling creature token whose P/T = fade counters on this.
//     When this leaves the battlefield, destroy all tokens created with it (no regen).
// ============================================================================
const p65eSaprolingBurstCreate = defineOp({
  op: 'p65eSaprolingBurstCreate',
  fields: {},
  execute(ctx) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const sourceEntry = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!you) return undefined
    const sourceId = ctx.stackObject.sourceCardId
    const sourceExits = sourceEntry?.card?.battlefieldExits ?? ctx.stackObject.sourceExits ?? 0
    const fadeCount = sourceEntry ? getCounterAmount(sourceEntry.card, 'fade') : 0
    const beforeIds = new Set((you.battlefieldCards ?? []).map((c) => c.id))
    createP65eTokens(ctx, you.id, {
      name: 'Saproling',
      typeLine: 'Token Creature — Saproling',
      power: fadeCount,
      toughness: fadeCount,
      colors: ['G'],
      keywords: [],
    }, 1)
    for (const perm of you.battlefieldCards ?? []) {
      if (!beforeIds.has(perm.id)) {
        perm.p65eSaprolingBurstSourceId = sourceId
        perm.p65eSaprolingBurstSourceExits = sourceExits
      }
    }
    return undefined
  },
  describe: () => 'create Saproling token with P/T linked to Saproling Burst fade counters',
})

// #63 Vraska, the Silencer: return opponent's dying creature to battlefield tapped under your control as a Treasure artifact.
export const vraskaReturnAsTreasure = defineOp({
  op: 'vraskaReturnAsTreasure',
  fields: {
    cardFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const entry = [ctx.bindings?.[step.cardFrom]].flat()[0]
    const cardId = entry?.cardId
    if (!controller || typeof cardId !== 'string') return undefined
    for (const seat of ctx.seats) {
      const idx = (seat.graveyardCards ?? []).findIndex((c) => c.id === cardId)
      if (idx === -1) continue
      const [card] = seat.graveyardCards.splice(idx, 1)
      seat.graveyardCount = seat.graveyardCards.length
      card.ownerSeatId = card.ownerSeatId ?? seat.id
      const beforeLen = ctx.events.length
      const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'graveyard')
      if (!placed.ok || !placed.entered) return undefined
      card.rotation = 90
      applyTreasureConversionEffects(ctx, card, 'permanent', false)
      const ev = ctx.events.slice(beforeLen).find((e) => e?.type === 'permanent-entered' && e.cardId === card.id)
      if (ev) {
        ev.wasCast = false
        ev.enteredTapped = true
        ev.enteredFromZone = 'graveyard'
        ev.enteredFromSeatId = seat.id
      }
      return undefined
    }
    return undefined
  },
  describe: () => 'return creature card to battlefield tapped as a Treasure artifact',
})

const p64eLiegeOfTheHollows = defineOp({
  op: 'p64eLiegeOfTheHollows',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const state = resume?.state ?? {
      order: apnapSeats(ctx).map((s) => s.id),
      index: 0,
      paidBySeat: {},
    }
    if (resume?.state) {
      const seatId = state.order[state.index]
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      const chosen = Number.parseInt(resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? '0', 10)
      if (seat && Number.isSafeInteger(chosen) && chosen > 0) {
        const pay = getManaPayment(seat, { generic: chosen })
        if (pay) {
          spendManaPayment(seat, pay)
          state.paidBySeat[seatId] = chosen
        }
      }
      state.index += 1
    }
    while (state.index < state.order.length) {
      const seatId = state.order[state.index]
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      const maxMana = seat ? Math.min(20, seatTotalMana(seat)) : 0
      if (seat && maxMana > 0) {
        const options = Array.from({ length: maxMana + 1 }, (_, n) => ({
          value: String(n),
          label: n === 0 ? 'Pay 0' : `Pay {${n}}`,
        }))
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: 'Liege of the Hollows: choose how much mana to pay for Squirrel tokens.',
            options,
          },
          state,
        }
      }
      state.index += 1
    }
    for (const seatId of state.order) {
      const amt = state.paidBySeat[seatId] ?? 0
      if (amt <= 0) continue
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      if (!seat) continue
      createCustomTokens(ctx, seat.id, amt, SQUIRREL_1_1_G)
    }
    return undefined
  },
  describe: () => 'Liege of the Hollows each player pays any mana for Squirrels',
})

export const TOKENS_SPECIALIZED_AND_AUCTION_OPS = [
  p64eLiegeOfTheHollows,
  p64fKodamaPutFromHand,
  p65bAnimalFriendSquirrel,
  p65cBendOrBreak,
  p65cCraftyCutpurseRegister,
  p65cExoticPetsCounters,
  p65cStormHerald,
  p65cThievesAuction,
  p65eGlimpseEndStep,
  p65eSaprolingBurstCreate,
  vraskaReturnAsTreasure,
]
