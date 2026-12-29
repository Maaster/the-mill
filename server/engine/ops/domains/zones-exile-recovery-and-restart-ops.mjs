// Comprehensive Rules domain effect operations: zones-exile.

import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { clearCardAttachments, countBattlefieldExit } from '../../../rules-state.mjs'
import { putCardIntoGraveyard, shuffleLibrary } from '../../../rules-state/graveyard-moves.mjs'
import { clearBattlefieldState, moveCardToExile, moveCardToHand } from '../../../table/card-movement.mjs'
import { shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { createDelayedTrigger } from '../../delayed.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { BINDING_NAME, liveSourceEntry, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { readFirstCardId, selectedIdsFromAnswer } from './op-context-helpers.mjs'
import { cleanCardForLibrary, findExileCard, syncCounts } from './op-zone-helpers.mjs'

// ---------------------------------------------------------------------------
// restartGame (Karn Liberated −14, CR 727)
// ---------------------------------------------------------------------------
function cleanCardForRestart(card) {
  const clone = structuredClone(card)
  clearBattlefieldState(clone)
  delete clone.exiledWithCardId
  delete clone.exiledWithSourceExits
  delete clone.exiledWithExits
  delete clone.landImpulsePermission
  delete clone.faceDown
  delete clone.isFlipped
  delete clone.isMorphedFaceDown
  delete clone.isDisguisedFaceDown
  delete clone.isCloakedFaceDown
  delete clone.isManifestedFaceDown
  delete clone.isSuspended
  delete clone.suspendInExile
  delete clone.timeCounters
  delete clone.plusOneCounters
  delete clone.minusOneCounters
  delete clone.numberCounter
  delete clone.otherCounters
  delete clone.damageMarked
  delete clone.attachedToCardId
  delete clone.attachedToSeatId
  delete clone.spaceSector
  delete clone.notedCreatureTypes
  delete clone.chosenColor
  delete clone.chosenCreatureType
  delete clone.textChangeEffects
  delete clone.textBoxExchange
  delete clone.createdWithSource
  clone.rotation = 0
  return clone
}

function isNonAuraPermanentCard(card) {
  const tl = String(card?.type_line ?? '').split('//', 1)[0]
  if (/\bAura\b/i.test(tl)) return false
  return /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(tl)
}

// ============================================================================
// ============================================================================
// #26 Oblivion Sower: retired
// ============================================================================

// ============================================================================
// #28 Rescue from the Underworld:
//     Choose target creature card in your graveyard. Return that card and the
//     sacrificed card to the battlefield under your control at the beginning of
//     your next upkeep. Exile Rescue from the Underworld.
// ============================================================================
const p65eRescueFromUnderworld = defineOp({
  op: 'p65eRescueFromUnderworld',
  fields: { targetCard: string({ maxLength: 80 }) },
  execute(ctx, step) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const paidIds = [
      ...(Array.isArray(ctx.stackObject.paidCosts)
        ? ctx.stackObject.paidCosts.flatMap((entry) => (Array.isArray(entry?.cards) ? entry.cards : []))
          .map((c) => (typeof c === 'string' ? c : (c?.cardId ?? c?.id)))
        : []),
      ...(ctx.stackObject.paidCostCards ?? []).map((entry) => (typeof entry === 'string' ? entry : (entry?.cardId ?? entry?.id))),
    ].filter((id) => typeof id === 'string')
    const cardIdsToReturn = [...new Set([step.targetCard, ...paidIds].filter((id) => typeof id === 'string'))]
    createDelayedTrigger(ctx, {
      when: { events: ['upkeep-begins', 'turn-upkeep-begins'], seat: 'you' },
      label: 'Return the target card and sacrificed card from graveyard to the battlefield under your control.',
      program: [{ op: 'p65eRescueReturnCards', cardIdsCsv: cardIdsToReturn.join(',') }],
    })
    ctx.stackObject.exileIfWouldEnterGraveyard = true
    return undefined
  },
  describe: () => 'schedule next-upkeep return of target and sacrificed creature cards, exile self',
})

// ============================================================================
// #31 Struggle for Sanity:
//     Target opponent reveals their hand. That player exiles a card from it,
//     then you exile a card from it. Repeat until all cards in that hand have
//     been exiled. That player returns the cards they exiled this way to their
//     hand and puts the rest into their graveyard.
// ============================================================================
const p65eStruggleForSanity = defineOp({
  op: 'p65eStruggleForSanity',
  decides: true,
  fields: { player: PLAYER_REF },
  execute(ctx, step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const opp = resolvePlayer(ctx, step.player)
    if (!you || !opp || opp.isEliminated) return undefined
    let oppExiled = resume?.state?.oppExiled ? [...resume.state.oppExiled] : []
    let youExiled = resume?.state?.youExiled ? [...resume.state.youExiled] : []
    let turn = resume?.state?.turn ?? 'opp'

    if (resume?.state) {
      const [pickedId] = selectedIdsFromAnswer(resume.answer)
      const hand = opp.handCards ?? []
      const chosen = hand.find((c) => c.id === pickedId) ?? hand[0]
      if (chosen) {
        const moved = moveCardToExile(ctx.seats, { id: chosen.id, sourceZone: 'hand', sourceSeatId: opp.id, targetSeatId: opp.id })
        if (moved.ok) {
          ctx.events.push({ type: 'card-exiled', seatId: opp.id, cardId: chosen.id, fromZone: 'hand' })
          if (turn === 'opp') oppExiled.push(chosen.id)
          else youExiled.push(chosen.id)
        }
      }
      turn = turn === 'opp' ? 'you' : 'opp'
    }

    const remaining = opp.handCards ?? []
    if (remaining.length > 0) {
      const chooserSeatId = turn === 'opp' ? opp.id : you.id
      const prompt = turn === 'opp'
        ? 'Struggle for Sanity: Exile a card from your hand (you will return cards you exile to your hand).'
        : 'Struggle for Sanity: Exile a card from target opponent\'s hand (cards you exile will go to their graveyard).'
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId,
          prompt,
          min: 1,
          max: 1,
          options: remaining.map((c) => ({ id: c.id, name: c.name, seatId: opp.id })),
        },
        state: { turn, oppExiled, youExiled },
      }
    }

    // All hand cards exiled: return oppExiled to opp's hand, put youExiled into opp's graveyard.
    for (const id of oppExiled) {
      const found = findExileCard(ctx.seats, id)
      if (!found) continue
      moveCardToHand(ctx.seats, { id, sourceZone: 'exile', sourceSeatId: found.seat.id, targetSeatId: opp.id })
    }
    for (const id of youExiled) {
      const found = findExileCard(ctx.seats, id)
      if (!found) continue
      const [card] = found.seat.exileCards.splice(found.index, 1)
      syncCounts(found.seat)
      putCardIntoGraveyard(opp, card, { from: 'exile', seats: ctx.seats, turnState: ctx.turnState })
    }
    syncCounts(opp)
    return undefined
  },
  describe: () => 'alternating exile opponent hand, return their picks to hand and put yours into graveyard',
})

// ============================================================================
// #81 Toluz, Clever Conductor:
//     Whenever you discard one or more cards, exile them from your graveyard
//     (linked to Toluz).
// ============================================================================
const p65eToluzExileDiscarded = defineOp({
  op: 'p65eToluzExileDiscarded',
  fields: {},
  execute(ctx) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const bound = ctx.bindings?.discarded
    const ev = ctx.stackObject.triggerEvent
    const ids = Array.isArray(bound) && bound.length > 0
      ? bound.map((b) => (typeof b === 'string' ? b : b?.cardId)).filter(Boolean)
      : Array.isArray(ev?.p65eDiscardBatchCardIds)
        ? ev.p65eDiscardBatchCardIds
        : (typeof ev?.cardId === 'string' ? [ev.cardId]
          : (typeof ctx.stackObject?.eventCardId === 'string' ? [ctx.stackObject.eventCardId] : []))
    for (const id of ids) {
      const found = (you.graveyardCards ?? []).find((c) => c.id === id)
      if (!found) continue
      const moved = moveCardToExile(ctx.seats, { id: found.id, sourceZone: 'graveyard', sourceSeatId: you.id, targetSeatId: you.id })
      if (moved.ok) {
        const ex = findExileCard(ctx.seats, found.id)?.card
        if (ex) linkExiledCard(ex, ctx.stackObject)
        ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: found.id, fromZone: 'graveyard', from: 'graveyard' })
      }
    }
    syncCounts(you)
    return undefined
  },
  describe: () => 'exile discarded cards from graveyard linked to Toluz',
})

export const restartGame = defineOp({
  op: 'restartGame',
  fields: {
    exemptLinkedNonAuraPermanents: optional(literal(true)),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const sourceId = ctx.stackObject.sourceCardId

    // 1. Collect exempted non-Aura permanent cards exiled with Karn (CR 727.5).
    const exempted = []
    const exemptedIds = new Set()
    if (step.exemptLinkedNonAuraPermanents === true && typeof sourceId === 'string') {
      for (const seat of ctx.seats) {
        for (const card of seat.exileCards ?? []) {
          if (card.isToken === true) continue
          if (card.exiledWithCardId === sourceId && isNonAuraPermanentCard(card)) {
            exempted.push(cleanCardForRestart(card))
            exemptedIds.add(card.id)
          }
        }
      }
    }

    // 2. Identify commanders (CR 727.5a).
    const commanderIdsBySeat = new Map()
    let hasAnyCommander = false
    for (const seat of ctx.seats) {
      const cmdIds = new Set()
      for (const field of ['commanderCard', 'partnerCommanderCard']) {
        if (seat[field]?.id) {
          cmdIds.add(seat[field].id)
          hasAnyCommander = true
        }
      }
      commanderIdsBySeat.set(seat.id, cmdIds)
    }

    // 3. Gather all non-exempted, non-token cards back to their owners' libraries (or command zones for commanders).
    const ownedCardsBySeat = new Map()
    for (const seat of ctx.seats) {
      if (!seat.isEliminated) ownedCardsBySeat.set(seat.id, [])
    }
    const seenCardIds = new Set(exemptedIds)
    const collectCard = (card, fallbackSeatId) => {
      if (!card || card.isToken === true || typeof card.id !== 'string' || seenCardIds.has(card.id)) return
      const ownerId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : fallbackSeatId
      if (!ownedCardsBySeat.has(ownerId)) return
      seenCardIds.add(card.id)
      // Non-exempted commanders return to command zone (CR 727.5a).
      if (commanderIdsBySeat.get(ownerId)?.has(card.id)) return
      ownedCardsBySeat.get(ownerId).push(cleanCardForRestart(card))
    }

    for (const seat of ctx.seats) {
      for (const zone of ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck']) {
        for (const card of seat[zone] ?? []) collectCard(card, seat.id)
      }
    }
    for (const item of ctx.turnState.stack ?? []) {
      if (item?.kind === 'spell' && item.spellCopy !== true && item.cardSnapshot) {
        collectCard(item.cardSnapshot, item.ownerSeatId ?? item.controllerSeatId)
      }
    }

    // 4. Reset every non-eliminated seat and draw opening hand of 7 cards (CR 727.1, 727.3).
    const defaultStartingLife = hasAnyCommander ? 40 : 20
    for (const seat of ctx.seats) {
      if (seat.isEliminated) continue
      seat.battlefieldCards = []
      seat.battlefieldCount = 0
      seat.handCards = []
      seat.handCount = 0
      seat.graveyardCards = []
      seat.graveyardCount = 0
      seat.exileCards = []
      seat.exileCount = 0
      seat.mainDeck = ownedCardsBySeat.get(seat.id) ?? []
      seat.deckCount = seat.mainDeck.length
      shuffleLibrary(seat)
      seat.lifeTotal = Number.isSafeInteger(seat.startingLifeTotal) ? seat.startingLifeTotal : defaultStartingLife
      seat.poisonCounters = 0
      seat.energyCounters = 0
      seat.radCounters = 0
      seat.experienceCounters = 0
      seat.ticketCounters = 0
      seat.playedLandCount = 0
      seat.commanderDamage = {}
      seat.commanderDamageByCardId = {}
      seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      delete seat.restrictedManaPool
      delete seat.failedDrawFromEmptyLibrary
      delete seat.hasCityBlessing
      // Draw 7 cards (CR 727.3).
      for (let i = 0; i < 7; i += 1) {
        if (seat.mainDeck.length === 0) {
          seat.failedDrawFromEmptyLibrary = true
          break
        }
        seat.handCards.push(seat.mainDeck.pop())
      }
      seat.handCount = seat.handCards.length
      seat.deckCount = seat.mainDeck.length
    }

    // 5. Reset turnState to turn 1 of the controller (CR 727.1a, 727.4).
    ctx.turnState.turnNumber = 1
    ctx.turnState.activeSeatId = controller.id
    ctx.turnState.prioritySeatId = controller.id
    ctx.turnState.step = 'untap'
    ctx.turnState.passedPrioritySeatIds = []
    ctx.turnState.stack = []
    ctx.turnState.continuousEffects = []
    ctx.turnState.replacementEffects = []
    ctx.turnState.delayedTriggers = []
    ctx.turnState.playerEffects = []
    ctx.turnState.attackers = []
    ctx.turnState.blockers = []
    ctx.turnState.combatDamageAssignments = []
    delete ctx.turnState.pendingChoice
    delete ctx.turnState.pendingTriggerTargets
    delete ctx.turnState.turnHistory
    delete ctx.turnState.monarchSeatId
    delete ctx.turnState.initiativeSeatId
    delete ctx.turnState.dayNight

    // 6. Put exempted non-Aura permanent cards onto battlefield under controller's control (CR 727.4).
    const enteredIds = []
    for (const card of exempted) {
      const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'exile')
      if (entered.ok && entered.entered) {
        enteredIds.push(card.id)
      }
    }
    ctx.events.push({
      type: 'game-restarted',
      startingSeatId: controller.id,
      exemptedCardIds: enteredIds,
    })
    return undefined
  },
  describe: () => 'restart the game with exempted linked exiled permanents',
})

// #35 Sorceress's Schemes: Return target card from graveyard or exile to its owner's hand.
export const returnGraveyardOrExiledToHand = defineOp({
  op: 'returnGraveyardOrExiledToHand',
  fields: {
    card: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    for (const seat of ctx.seats) {
      for (const [zoneField, countField] of [['graveyardCards', 'graveyardCount'], ['exileCards', 'exileCount']]) {
        const idx = (seat[zoneField] ?? []).findIndex((c) => c.id === step.card)
        if (idx === -1) continue
        const [card] = seat[zoneField].splice(idx, 1)
        seat[countField] = seat[zoneField].length
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
        const owner = ctx.seats.find((s) => s.id === ownerSeatId) ?? seat
        const cleaned = cleanCardForLibrary(card)
        delete cleaned.exiledFaceDown
        delete cleaned.exiledWithCardId
        delete cleaned.isSuspended
        delete cleaned.landImpulsePermission
        owner.handCards ??= []
        owner.handCards.push(cleaned)
        owner.handCount = owner.handCards.length
        return undefined
      }
    }
    return undefined
  },
  describe: () => "return graveyard or exiled card to owner's hand",
})

export const returnHofriExiledToGraveyard = defineOp({
  op: 'returnHofriExiledToGraveyard',
  fields: {
    exiledCardId: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    for (const s of ctx.seats) {
      const idx = (s.exileCards ?? []).findIndex((c) => c.id === step.exiledCardId)
      if (idx >= 0) {
        const [card] = s.exileCards.splice(idx, 1)
        s.exileCount = s.exileCards.length
        const owner = ctx.seats.find((o) => o.id === (card.ownerSeatId ?? s.id)) ?? s
        putCardIntoGraveyard(owner, card, { from: 'exile', seats: ctx.seats, turnState: ctx.turnState, events: ctx.events })
        break
      }
    }
    return undefined
  },
  describe: () => 'return linked exiled card to its owner\'s graveyard',
})

// ---------------------------------------------------------------------------
// 9. Scheming Fence / Koh: store chosen card id on source permanent
// ---------------------------------------------------------------------------
export const setSourceChosenCard = defineOp({
  op: 'setSourceChosenCard',
  fields: {
    field: literal('schemingFence', 'koh'),
    cardFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    let live = liveSourceEntry(ctx)
    if (!live && ctx.stackObject?.controllerSeatId !== undefined) {
      const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId)
      const pending = (controller?.battlefieldCards ?? []).find((c) => c.entryProgramPending === true)
      if (pending) live = { seat: controller, card: pending }
    }
    const targetHolder = live?.card ?? ctx.stackObject?.cardSnapshot
    if (!targetHolder) return undefined
    const cardId = readFirstCardId(ctx, step.cardFrom)
    if (!cardId) return undefined
    if (step.field === 'schemingFence') {
      const target = findBattlefieldCard(ctx.seats, cardId)
      if (!target) return undefined
      targetHolder.schemingFenceChosenCardId = target.card.id
      targetHolder.schemingFenceChosenExits = target.card.battlefieldExits ?? 0
    } else if (step.field === 'koh') {
      targetHolder.kohChosenExiledCardId = cardId
    }
    return undefined
  },
  describe: () => 'record chosen linked card on source permanent',
})

// #10 Warp World: Each player shuffles all permanents they own into library, reveals that many,
// puts all artifact/creature/land cards onto BF simultaneously, then enchantments onto BF simultaneously, rest on bottom.
export const warpWorldResolve = defineOp({
  op: 'warpWorldResolve',
  fields: {},
  execute(ctx) {
    const activeSeats = ctx.seats.filter((s) => !s.isEliminated)
    const ownedCounts = new Map(activeSeats.map((s) => [s.id, 0]))
    for (const controller of activeSeats) {
      const bf = controller.battlefieldCards ?? []
      for (let i = bf.length - 1; i >= 0; i -= 1) {
        const card = bf[i]
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id
        const owner = ctx.seats.find((s) => s.id === ownerSeatId && !s.isEliminated) ?? controller
        clearCardAttachments(ctx.seats, card.id)
        countBattlefieldExit(card)
        bf.splice(i, 1)
        controller.battlefieldCount = bf.length
        ownedCounts.set(owner.id, (ownedCounts.get(owner.id) ?? 0) + 1)
        if (card.isToken !== true) {
          owner.mainDeck ??= []
          owner.mainDeck.push(cleanCardForLibrary(card))
          owner.deckCount = owner.mainDeck.length
        }
        ctx.events.push({
          type: 'permanent-left-battlefield',
          cardId: card.id,
          seatId: controller.id,
          ownerSeatId: owner.id,
          cardName: card.name,
          destination: 'library',
        })
      }
    }
    const revealedBySeat = new Map()
    for (const seat of activeSeats) {
      const n = ownedCounts.get(seat.id) ?? 0
      if (n > 0) shuffleLibraryForEffect(seat, ctx.events)
      seat.mainDeck ??= []
      const take = Math.min(n, seat.mainDeck.length)
      const revealed = take > 0 ? seat.mainDeck.splice(seat.mainDeck.length - take, take).reverse() : []
      seat.deckCount = seat.mainDeck.length
      if (revealed.length > 0) {
        ctx.events.push({
          type: 'cards-revealed',
          seatId: seat.id,
          cardIds: revealed.map((c) => c.id),
          cardNames: revealed.map((c) => c.name),
        })
      }
      revealedBySeat.set(seat.id, revealed)
    }
    // Stage 1: Artifact, Creature, and Land cards enter simultaneously.
    const stage1 = []
    const stage2 = []
    const stage3 = []
    for (const seat of activeSeats) {
      for (const card of revealedBySeat.get(seat.id) ?? []) {
        const frontTypes = (card.type_line ?? '').split('//', 1)[0]
        if (/\b(Artifact|Creature|Land)\b/i.test(frontTypes)) stage1.push({ seat, card })
        else if (/\bEnchantment\b/i.test(frontTypes)) stage2.push({ seat, card })
        else stage3.push({ seat, card })
      }
    }
    const placeStage = (items) => {
      const ids = items.map(({ card }) => card.id)
      for (const { seat, card } of items) {
        card.ownerSeatId = seat.id
        const beforeLen = ctx.events.length
        const placed = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'library')
        if (!placed.ok || !placed.entered) continue
        const ev = ctx.events.slice(beforeLen).find((e) => e?.type === 'permanent-entered' && e.cardId === card.id)
        if (ev) {
          ev.wasCast = false
          ev.enteredFromZone = 'library'
          ev.enteredFromSeatId = seat.id
          if (ids.length > 1) {
            Object.defineProperty(ev, 'enteredWith', { value: ids.filter((id) => id !== card.id), enumerable: false, configurable: true })
          }
        }
      }
    }
    placeStage(stage1)
    placeStage(stage2)
    // Stage 3: Remaining cards go on the bottom of their owners' libraries.
    for (const { seat, card } of stage3) {
      seat.mainDeck ??= []
      seat.mainDeck.unshift(card)
      seat.deckCount = seat.mainDeck.length
    }
    return undefined
  },
  describe: () => 'resolve Warp World',
})

export const ZONES_EXILE_RECOVERY_AND_RESTART_OPS = [
  p65eRescueFromUnderworld,
  p65eStruggleForSanity,
  p65eToluzExileDiscarded,
  restartGame,
  returnGraveyardOrExiledToHand,
  returnHofriExiledToGraveyard,
  setSourceChosenCard,
  warpWorldResolve,
]
