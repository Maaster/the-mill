// Comprehensive Rules domain effect operations: choices-votes-naming.

import { getCardSpell, getCardSpellDefinition } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getManaPayment, tapBasicLandForMana } from '../../../rules-mana.mjs'
import { createCardCopyTokenForRules, putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { sacrificePermanentForRules } from '../../../rules-state.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { flipCoinForPlayer } from '../dice.mjs'
import { discardFromHandForRules } from '../../../rules-state/rules-discard.mjs'
import { recordGuessOrPileAction } from '../../domains/zone-and-target-rules.mjs'
import { cardTypeLineInZone } from '../../object-characteristics.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { runResumableDamageBatch } from '../../resumable-events.mjs'
import { string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  cardManaValue,
  defineAdaptedOp,
  getSourceLki,
  liveSeatsInTurnOrder,
  readBoundString,
} from './op-context-helpers.mjs'

function returnBattlefieldCardToOwnerHand(ctx, seat, card) {
  if (!seat || !card) return false
  const idx = (seat.battlefieldCards ?? []).findIndex((c) => c.id === card.id)
  if (idx === -1) return false
  seat.battlefieldCards.splice(idx, 1)
  seat.battlefieldCount = seat.battlefieldCards.length
  if (Array.isArray(ctx.turnState.attackers)) {
    ctx.turnState.attackers = ctx.turnState.attackers.filter((a) => a.cardId !== card.id)
  }
  if (Array.isArray(ctx.turnState.blockers)) {
    ctx.turnState.blockers = ctx.turnState.blockers.filter((b) => b.cardId !== card.id && b.attackerId !== card.id)
  }
  const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
  const owner = ctx.seats.find((s) => s.id === ownerSeatId) ?? seat
  if (card.isToken !== true) {
    const moved = { ...card }
    delete moved.rotation
    delete moved.x
    delete moved.y
    delete moved.damageMarked
    delete moved.deathtouchDamageMarked
    delete moved.summoningSick
    owner.handCards ??= []
    owner.handCards.push(moved)
    owner.handCount = owner.handCards.length
  }
  ctx.events.push({
    type: 'permanent-returned',
    cardId: card.id,
    seatId: owner.id,
    previousSeatId: seat.id,
    cardName: card.name,
    destination: 'hand',
  })
  return true
}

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
      const spellDef = getCardSpellDefinition(card) ?? card.rulesSpell ?? null
      const manaCost = def?.cost?.mana ?? spellDef?.manaCost ?? { generic: 0 }
      if (def?.cost?.noMana === true || spellDef?.noManaCost === true) return undefined // Uncastable without alt cost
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
            spellCard: { ...structuredClone(card), ...(spellDef ? { rulesSpell: spellDef } : {}) },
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

// ---------------------------------------------------------------------------
// 8. Kindle the Carnage (#37): discard a card at random, deal MV damage to each creature, may repeat
// ---------------------------------------------------------------------------
const p65bKindleTheCarnage = defineOp({
  op: 'p65bKindleTheCarnage',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined

    if (resume.state?.__replDamage) {
      const res = runResumableDamageBatch(ctx, [], resume)
      if (res.decision) return res
      if ((seat.handCards ?? []).length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: 'Repeat Kindle the Carnage (discard another card at random)?',
          options: [
            { value: 'yes', label: 'Repeat (discard a card at random)' },
            { value: 'no', label: 'Stop' },
          ],
        },
        state: { repeatPrompt: true },
      }
    }

    if (resume.state) {
      if (resume.answer?.value !== 'yes') return undefined
    }

    const hand = seat.handCards ?? []
    if (hand.length === 0) return undefined
    const pickIdx = randomInt(hand.length)
    const chosen = hand[pickIdx]
    const mv = cardManaValue(chosen)
    const res = discardFromHandForRules(ctx.seats, ctx.turnState, ctx.stackObject, seat, chosen.id, false, {}, ctx.events)
    if (res?.ok && Array.isArray(res.events)) ctx.events.push(...res.events)
    if (mv > 0) {
      const targets = []
      for (const s of ctx.seats ?? []) {
        if (s.isEliminated) continue
        for (const perm of s.battlefieldCards ?? []) {
          const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          if (isCreature(perm, ch)) targets.push(perm.id)
        }
      }
      if (targets.length > 0) {
        const res = runResumableDamageBatch(ctx, targets.map((id) => ({ targetCardId: id, amount: mv })), {})
        if (res.decision) return res
      }
    }
    if ((seat.handCards ?? []).length === 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: 'Repeat Kindle the Carnage (discard another card at random)?',
        options: [
          { value: 'yes', label: 'Repeat (discard a card at random)' },
          { value: 'no', label: 'Stop' },
        ],
      },
      state: { repeatPrompt: true },
    }
  },
  describe: () => 'discard a card at random, deal its mana value to each creature, optionally repeat',
})

// ---------------------------------------------------------------------------
// 18. The Toymaker's Trap (#79): secret unchosen 1..5, opponent guesses
// ---------------------------------------------------------------------------
const p64fToymakersTrapUpkeep = defineAdaptedOp({
  op: 'p64fToymakersTrapUpkeep',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    const lki = getSourceLki(ctx)
    const exits = source?.battlefieldExits ?? lki?.card?.battlefieldExits ?? 0
    const prevRecord = source?.toymakerUsedNumbers?.exits === exits ? source.toymakerUsedNumbers.values : []
    const remaining = [1, 2, 3, 4, 5].filter((n) => !prevRecord.includes(n))
    if (remaining.length === 0) return undefined

    const opps = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id).filter((s) => s.id !== controller.id)
    const state = resume.state ? { ...resume.state } : { phase: 'pickNum', chosenNum: null, oppId: null }

    if (state.phase === 'pickNum') {
      if (resume.stage !== 'numPicked') {
        return {
          suspend: {
            stage: 'numPicked',
            state,
            decision: {
              kind: 'chooseOption',
              chooserSeatId: controller.id,
              prompt: "The Toymaker's Trap: secretly choose a number between 1 and 5 that hasn't been chosen.",
              options: remaining.map((n) => ({ value: String(n), label: String(n) })),
            },
          },
        }
      }
      const picked = Number(resume.answer?.value)
      state.chosenNum = remaining.includes(picked) ? picked : remaining[0]
      if (source) {
        source.toymakerUsedNumbers = { exits, values: [...prevRecord, state.chosenNum] }
      }
      if (opps.length === 0) return undefined
      if (opps.length === 1) {
        state.oppId = opps[0].id
        state.phase = 'guess'
      } else {
        state.phase = 'pickOpp'
      }
    }

    if (state.phase === 'pickOpp') {
      if (resume.stage !== 'oppPicked') {
        return {
          suspend: {
            stage: 'oppPicked',
            state,
            decision: {
              kind: 'choosePlayer',
              chooserSeatId: controller.id,
              prompt: "The Toymaker's Trap: choose an opponent to guess your number.",
              seatIds: opps.map((s) => s.id),
            },
          },
        }
      }
      state.oppId = Number.isSafeInteger(resume.answer?.seatId) ? resume.answer.seatId : opps[0].id
      state.phase = 'guess'
    }

    if (state.phase === 'guess') {
      if (resume.stage !== 'guessed') {
        return {
          suspend: {
            stage: 'guessed',
            state,
            decision: {
              kind: 'chooseOption',
              chooserSeatId: state.oppId,
              prompt: "The Toymaker's Trap: guess which number (1–5) was secretly chosen.",
              options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) })),
            },
          },
        }
      }
      const guess = Number(resume.answer?.value)
      const validGuess = Number.isSafeInteger(guess) && guess >= 1 && guess <= 5 ? guess : 1
      ctx.events.push({
        type: 'secret-choice-revealed',
        seatId: controller.id,
        cardId: ctx.stackObject.sourceCardId,
        kind: 'number',
        value: state.chosenNum,
        guess: validGuess,
      })
      if (validGuess === state.chosenNum) {
        if (source) {
          const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, source.id)
          if (sacrificed?.event) ctx.events.push(sacrificed.event)
        }
      } else {
        return {
          branch: [
            { op: 'loseLife', players: { seat: state.oppId }, amount: validGuess, failSilently: true },
            { op: 'draw', players: { seat: controller.id }, amount: 1 },
          ],
        }
      }
    }
    return undefined
  },
  describe: () => "The Toymaker's Trap secret unchosen number and opponent guess",
})

// ---------------------------------------------------------------------------
// 12. Zndrsplt's Judgment (#28): choose friend/foe per player, copy / bounce
// ---------------------------------------------------------------------------
const p64fZndrspltsJudgment = defineAdaptedOp({
  op: 'p64fZndrspltsJudgment',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const ordered = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id)
    const state = resume.state
      ? { ...resume.state, friends: [...resume.state.friends], foes: [...resume.state.foes] }
      : { phase: 'classify', idx: 0, seatIds: ordered.map((s) => s.id), friends: [], foes: [] }

    if (resume.stage === 'classified') {
      const sid = state.seatIds[state.idx]
      if (resume.answer?.value === 'foe') state.foes.push(sid)
      else state.friends.push(sid)
      state.idx += 1
    } else if (resume.stage === 'friendCopied') {
      const sid = state.friends[state.idx]
      const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
      const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : null
      const found = seat && pickedId ? findBattlefieldCard(ctx.seats, pickedId) : null
      if (found && found.seat.id === seat.id) {
        createCardCopyTokenForRules(ctx.seats, ctx.turnState, seat, found.card, {}, ctx.events)
      }
      state.idx += 1
    } else if (resume.stage === 'foeBounced') {
      const sid = state.foes[state.idx]
      const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
      const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : null
      const found = seat && pickedId ? findBattlefieldCard(ctx.seats, pickedId) : null
      if (found && found.seat.id === seat.id) {
        returnBattlefieldCardToOwnerHand(ctx, seat, found.card)
      }
      state.idx += 1
    }

    if (state.phase === 'classify') {
      if (state.idx < state.seatIds.length) {
        const sid = state.seatIds[state.idx]
        const targetSeat = ctx.seats.find((s) => s.id === sid)
        return {
          suspend: {
            stage: 'classified',
            state,
            decision: {
              kind: 'chooseOption',
              chooserSeatId: controller.id,
              prompt: `Zndrsplt's Judgment: choose friend or foe for ${targetSeat?.playerName ?? `Player ${sid}`}.`,
              options: [
                { value: 'friend', label: 'Friend (create a token copy of a creature they control)' },
                { value: 'foe', label: 'Foe (return a creature they control to hand)' },
              ],
            },
          },
        }
      }
      state.phase = 'friends'
      state.idx = 0
    }

    if (state.phase === 'friends') {
      while (state.idx < state.friends.length) {
        const sid = state.friends[state.idx]
        const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
        const creatures = (seat?.battlefieldCards ?? []).filter((c) =>
          isCreature(c, deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
        if (creatures.length === 0) { state.idx += 1; continue }
        return {
          suspend: {
            stage: 'friendCopied',
            state,
            decision: {
              kind: 'chooseObjects',
              chooserSeatId: seat.id,
              prompt: "Zndrsplt's Judgment (Friend): choose a creature you control to copy.",
              min: 1,
              max: 1,
              cardIds: creatures.map((c) => c.id),
            },
          },
        }
      }
      state.phase = 'foes'
      state.idx = 0
    }

    if (state.phase === 'foes') {
      while (state.idx < state.foes.length) {
        const sid = state.foes[state.idx]
        const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
        const creatures = (seat?.battlefieldCards ?? []).filter((c) =>
          isCreature(c, deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
        if (creatures.length === 0) { state.idx += 1; continue }
        return {
          suspend: {
            stage: 'foeBounced',
            state,
            decision: {
              kind: 'chooseObjects',
              chooserSeatId: seat.id,
              prompt: "Zndrsplt's Judgment (Foe): choose a creature you control to return to its owner's hand.",
              min: 1,
              max: 1,
              cardIds: creatures.map((c) => c.id),
            },
          },
        }
      }
    }
    return undefined
  },
  describe: () => "Zndrsplt's Judgment friend-or-foe choices and effects",
})

export const CHOICES_PILES_AND_FLIPS_OPS = [
  p64fToymakersTrapUpkeep,
  p64fZndrspltsJudgment,
  p65bKindleTheCarnage,
  toymakerExilePiles,
  wordOfCommandResolve,
  yusriFlipCoins,
]
