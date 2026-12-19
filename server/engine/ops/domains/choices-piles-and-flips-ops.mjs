// Comprehensive Rules domain effect operations: choices-votes-naming.

import { getCardSpell } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { getManaPayment, tapBasicLandForMana } from '../../../rules-mana.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { flipCoinForPlayer } from '../../../rules-state/random-events.mjs'
import { recordGuessOrPileAction } from '../../domains/zone-and-target-rules.mjs'
import { cardTypeLineInZone } from '../../object-characteristics.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { defineOp } from '../define.mjs'
import { readBoundString } from './op-context-helpers.mjs'

// #54 The Celestial Toymaker: look at top 3, exile any number face-down and rest face-up,
// defending player chooses one pile, put that pile into your hand.
export const toymakerExilePiles = defineOp({
  op: 'toymakerExilePiles',
  decides: true,
  fields: {
    defender: PLAYER_REF,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const defender = resolvePlayer(ctx, step.defender)
    if (!controller || !Array.isArray(controller.mainDeck)) return undefined
    const deck = controller.mainDeck
    const state = resume.state ? { ...resume.state } : null

    if (!state) {
      recordGuessOrPileAction(ctx.turnState, ctx.stackObject?.id)
      const count = Math.min(3, deck.length)
      if (count === 0) return undefined
      const topCards = deck.slice(deck.length - count).reverse()
      const cardIds = topCards.map((c) => c.id)
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Choose any number of these cards to exile in the face-down pile (the rest are exiled face up).',
          min: 0,
          max: cardIds.length,
          options: topCards.map((c) => ({ id: c.id, label: c.name ?? 'Card' })),
        },
        state: { phase: 'split', cardIds },
      }
    }

    if (state.phase === 'split') {
      const faceDownIds = new Set(Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : [])
      const faceDownPile = []
      const faceUpPile = []
      controller.exileCards ??= []
      for (const id of state.cardIds) {
        const idx = deck.findIndex((c) => c.id === id)
        if (idx === -1) continue
        const [card] = deck.splice(idx, 1)
        const isDown = faceDownIds.has(id)
        card.exiledFaceDown = isDown
        controller.exileCards.push(card)
        if (isDown) faceDownPile.push(card.id)
        else faceUpPile.push(card.id)
      }
      controller.deckCount = deck.length
      controller.exileCount = controller.exileCards.length
      const chooser = defender ?? controller
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: chooser.id,
          prompt: `Choose a pile to put into ${controller.name ?? 'attacker'}'s hand (Face-down: ${faceDownPile.length} card(s); Face-up: ${faceUpPile.length} card(s)).`,
          options: [
            { value: 'faceDown', label: `Face-down pile (${faceDownPile.length})` },
            { value: 'faceUp', label: `Face-up pile (${faceUpPile.length})` },
          ],
        },
        state: { phase: 'pickPile', faceDownPile, faceUpPile },
      }
    }

    if (state.phase === 'pickPile') {
      const chosenIds = new Set(resume.answer?.value === 'faceDown' ? state.faceDownPile : state.faceUpPile)
      controller.handCards ??= []
      for (let i = (controller.exileCards ?? []).length - 1; i >= 0; i -= 1) {
        const card = controller.exileCards[i]
        if (!chosenIds.has(card.id)) continue
        controller.exileCards.splice(i, 1)
        delete card.exiledFaceDown
        controller.handCards.push(card)
      }
      controller.exileCount = (controller.exileCards ?? []).length
      controller.handCount = controller.handCards.length
      return undefined
    }
    return undefined
  },
  describe: () => 'exile top three into face-down and face-up piles for defender to choose',
})

// ============================================================================
// 19. Word of Command (#42): Look at target opponent's hand, choose a card, force them to play it
// ============================================================================
export const wordOfCommandResolve = defineOp({
  op: 'wordOfCommandResolve',
  decides: true,
  fields: {
    targetPlayer: PLAYER_REF,
  },
  execute(ctx, step, resume = {}) {
    const controllerSeat = resolvePlayer(ctx, 'you')
    const victimSeat = resolvePlayer(ctx, step.targetPlayer)
    if (!controllerSeat || !victimSeat) return undefined
    const hand = victimSeat.handCards ?? []
    if (!resume.state) {
      if (hand.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeat.id,
          prompt: `Word of Command: choose a card from ${victimSeat.playerName || `Player ${victimSeat.id}`}'s hand to play.`,
          options: hand.slice(0, 100).map((c) => ({ value: c.id, label: String(c.name ?? 'Card').slice(0, 200) })),
        },
        state: { stage: 'choseCard', victimSeatId: victimSeat.id },
      }
    }

    if (resume.state.stage === 'choseCard') {
      const chosenId = resume.answer?.value
      const idx = hand.findIndex((c) => c.id === chosenId)
      if (idx < 0) return undefined
      const card = hand[idx]
      const isLand = /\bLand\b/i.test(cardTypeLineInZone(card))
      if (isLand) {
        // CR 305.3: A player can play a land during resolution only if it's their turn and they have a land play available
        const isVictimsTurn = ctx.turnState.activeSeatId === victimSeat.id
        const maxLandPlays = 1 + (ctx.turnState.additionalLandPlaysThisTurn ?? 0)
        const usedLandPlays = ctx.turnState.landPlaysThisTurn ?? 0
        if (isVictimsTurn && usedLandPlays < maxLandPlays) {
          const [moved] = hand.splice(idx, 1)
          victimSeat.handCount = hand.length
          ctx.turnState.landPlaysThisTurn = usedLandPlays + 1
          ctx.turnState.landPlayUsedThisTurn = true
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, victimSeat, moved, ctx.events, 'hand')
        }
        return undefined
      }
      // Otherwise, spell: try tapping victim's lands for mana as needed to pay its mana cost
      const def = getCardSpell(card)
      const manaCost = def?.cost?.mana ?? { generic: 0 }
      if (def?.cost?.noMana === true) return undefined // Uncastable without alt cost
      let payment = getManaPayment(victimSeat, manaCost, undefined, false, false, ctx.seats)
      if (!payment) {
        // Activate mana abilities of victim's untapped lands to generate mana for playing the card
        const savedPriority = ctx.turnState.prioritySeatId
        ctx.turnState.prioritySeatId = victimSeat.id
        try {
          for (const perm of [...(victimSeat.battlefieldCards ?? [])]) {
            if (perm.rotation === 90) continue
            const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
            if (!/\bLand\b/i.test(ch.typeLine ?? perm.type_line ?? '')) continue
            const res = tapBasicLandForMana(ctx.seats, ctx.turnState, victimSeat.id, perm.id)
            if (res?.ok && Array.isArray(res.events)) ctx.events.push(...res.events)
            payment = getManaPayment(victimSeat, manaCost, undefined, false, false, ctx.seats)
            if (payment) break
          }
        } finally {
          ctx.turnState.prioritySeatId = savedPriority
        }
      }
      if (!payment) return undefined // Victim is unable to pay for the chosen card
      // Offer casting it as victim (with Word of Command's controller making choices)
      return {
        decision: {
          type: 'castOffer',
          chooserSeatId: victimSeat.id,
          sourceZone: 'effect',
          mustCast: true,
          prompt: `Word of Command: cast ${card.name} for ${victimSeat.playerName || `Player ${victimSeat.id}`}.`,
          options: [{
            id: card.id,
            name: String(card.name ?? 'Card').slice(0, 200),
            seatId: victimSeat.id,
            zone: 'hand',
            castAsSeatId: victimSeat.id,
            resolutionControllerSeatId: controllerSeat.id,
            spellCard: { ...structuredClone(card), ...(def ? { rulesSpell: def } : {}) },
          }],
        },
        state: { stage: 'offeredCast' },
      }
    }
    return undefined
  },
  describe: () => 'look at target opponent\'s hand, choose a card, and have them play it if able',
})

// #71 Yusri, Fortune's Flame: flip `count` coins (1..5), draw 1 per win, source deals 2 damage to you per loss,
// and if 5 flips won this way, grant free casts from hand this turn.
export const yusriFlipCoins = defineOp({
  op: 'yusriFlipCoins',
  fields: {
    countFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const rawStr = readBoundString(ctx, step.countFrom)
    const raw = ctx.bindings?.[step.countFrom]
    const parsed = Number(rawStr ?? raw?.value ?? raw ?? 1)
    const count = Math.max(1, Math.min(5, Number.isFinite(parsed) ? Math.floor(parsed) : 1))
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId)
    if (!controller) return undefined
    let wins = 0
    let losses = 0
    for (let i = 0; i < count; i += 1) {
      const flip = flipCoinForPlayer(ctx.seats, controller.id)
      ctx.events.push({ type: 'coin-flipped', seatId: controller.id, won: flip.won, flips: flip.flips })
      if (flip.won) wins += 1
      else losses += 1
    }
    const steps = []
    if (wins > 0) {
      steps.push({ op: 'draw', players: { seat: controller.id }, amount: wins })
    }
    if (losses > 0) {
      const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
        ?? ctx.stackObject?.cardSnapshot
      const sourceCardId = source?.id ?? ctx.stackObject?.sourceCardId
      for (let i = 0; i < losses; i += 1) {
        steps.push({
          op: 'dealDamage',
          ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
          ...(source ? { sourceCardSnapshot: source } : {}),
          sourceControllerSeatId: controller.id,
          targetSeatId: controller.id,
          amount: 2,
        })
      }
    }
    if (wins >= 5) {
      addPlayerEffect(ctx.turnState, {
        kind: 'freeCastFromHand',
        seatId: controller.id,
        sourceCardId: ctx.stackObject?.sourceCardId ?? '',
        expires: 'endOfTurn',
        createdTurnNumber: ctx.turnState.turnNumber,
      })
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'flip chosen number of coins for Yusri',
})

export const CHOICES_PILES_AND_FLIPS_OPS = [
  toymakerExilePiles,
  wordOfCommandResolve,
  yusriFlipCoins,
]
