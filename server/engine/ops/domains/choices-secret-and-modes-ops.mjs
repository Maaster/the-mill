// Comprehensive Rules domain effect operations: choices-votes-naming.

import { cardHasRule, getCardRuleDefinition } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, isCreature } from '../../../rules-characteristics.mjs'
import { adjustPermanentCounterForRules, canSacrificePermanentForRules, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { phaseOutPermanent } from '../../../rules-state/rules-phasing.mjs'
import { opponentsProhibitSacrificeOnly } from '../../domains/choices-and-players.mjs'
import { opponentsProhibitDiscardOrSacrifice } from '../../domains/planeswalkers-and-loyalty.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { runResumableDamageBatch, runResumableDrawBatch } from '../../resumable-events.mjs'
import { arrayOf, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  apnapSeats,
  defineAdaptedOp,
  getEntryOrSourceCard,
  getSourceLki,
  liveSeatsInTurnOrder,
  normalizeP64fAnswer,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { createP64fTokens, lookupCardAcrossZones, transferLastingControl } from './op-zone-helpers.mjs'

// ---------------------------------------------------------------------------
// 14. Stick Together (#36): each player chooses a party (Cleric/Rogue/Warrior/Wizard), sacrifices rest
// ---------------------------------------------------------------------------
const PARTY_ROLES = ['Cleric', 'Rogue', 'Warrior', 'Wizard']

// ---------------------------------------------------------------------------
// 22. Disciple of Caelus Nin (#45): Starting with you, each player chooses up
//     to five permanents they control. All other permanents not chosen phase out.
// ---------------------------------------------------------------------------
const p64eDiscipleCaelusNin = defineOp({
  op: 'p64eDiscipleCaelusNin',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const state = resume?.state ?? {
      order: apnapSeats(ctx, ctx.stackObject.controllerSeatId).map((s) => s.id),
      index: 0,
      chosenIds: [],
    }
    if (resume?.state) {
      const picked = (resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []).slice(0, 5)
      state.chosenIds.push(...picked)
      state.index += 1
    }
    while (state.index < state.order.length) {
      const seat = ctx.seats.find((s) => s.id === state.order[state.index] && !s.isEliminated)
      const perms = seat?.battlefieldCards ?? []
      if (seat && perms.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: seat.id,
            prompt: 'Disciple of Caelus Nin: choose up to five permanents you control to keep phased in.',
            min: 0,
            max: Math.min(5, perms.length),
            options: perms.map((p) => ({ id: p.id, name: String(p.name ?? 'Card').slice(0, 200), seatId: p.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state,
        }
      }
      state.index += 1
    }
    const chosenSet = new Set(state.chosenIds)
    const sourceId = ctx.stackObject.sourceCardId
    const toPhaseOut = []
    for (const s of ctx.seats) {
      for (const p of s.battlefieldCards ?? []) {
        if (p.id === sourceId || chosenSet.has(p.id)) continue
        toPhaseOut.push(p.id)
      }
    }
    for (const id of toPhaseOut) {
      ctx.events.push(...phaseOutPermanent(ctx.seats, id))
    }
    return undefined
  },
  describe: () => 'Disciple of Caelus Nin each player chooses up to 5, rest phase out',
})

const p64eHawkeyeResolveModes = defineOp({
  op: 'p64eHawkeyeResolveModes',
  decides: true,
  fields: { modes: arrayOf(string({ maxLength: 24 }), { min: 1, max: 3 }) },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const state = resume?.state ? { modes: [...resume.state.modes], index: resume.state.index } : { modes: [...step.modes], index: 0 }
    if (resume?.state?.__replDamage) {
      const res = runResumableDamageBatch(ctx, [], resume, { outerState: { modes: state.modes, index: state.index } })
      if (res.decision) return res
      state.index += 1
    } else if (resume?.state) {
      const doneMode = state.modes[state.index]
      if (doneMode === 'net') {
        const pickedId = resume.answer?.cardIds?.[0] ?? resume.answer?.selectedValues?.[0]
        const live = typeof pickedId === 'string' ? findBattlefieldCard(ctx.seats, pickedId) : null
        if (live) {
          pushContinuous(ctx, {
            sourceCardId: ctx.stackObject.sourceCardId,
            controllerSeatId: controller.id,
            duration: 'endOfTurn',
            targetCardId: live.card.id,
            affectedExits: { [live.card.id]: live.card.battlefieldExits ?? 0 },
            layer: 'ability',
            operation: { type: 'cantBlock' },
          })
        }
      } else if (doneMode === 'explosive') {
        const val = String(resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? '')
        const sid = val.startsWith('seat:') ? Number.parseInt(val.slice(5), 10) : Number.parseInt(val, 10)
        if (Number.isSafeInteger(sid)) {
          const res = runResumableDamageBatch(ctx, [{ targetSeatId: sid, amount: 2 }], {}, { outerState: { modes: state.modes, index: state.index } })
          if (res.decision) return res
        }
      } else if (doneMode === 'boomerang') {
        const pickedId = resume.answer?.cardIds?.[0] ?? resume.answer?.selectedValues?.[0]
        if (typeof pickedId === 'string') {
          const idx = (controller.handCards ?? []).findIndex((c) => c.id === pickedId)
          if (idx >= 0) {
            const [discarded] = controller.handCards.splice(idx, 1)
            controller.handCount = controller.handCards.length
            putCardIntoGraveyard(controller, discarded, { from: 'hand', seats: ctx.seats, turnState: ctx.turnState })
            ctx.events.push({ type: 'card-discarded', seatId: controller.id, cardId: discarded.id, cardName: discarded.name })
          }
        }
        if ((controller.mainDeck ?? []).length > 0) {
          const card = controller.mainDeck.pop()
          controller.deckCount = controller.mainDeck.length
          controller.handCards.push(card)
          controller.handCount = controller.handCards.length
          ctx.events.push({ type: 'card-drawn', seatId: controller.id, cardId: card.id })
        }
      }
      state.index += 1
    }
    while (state.index < state.modes.length) {
      const mode = state.modes[state.index]
      if (mode === 'net') {
        const creatures = ctx.seats.flatMap((s) => (s.isEliminated ? [] : (s.battlefieldCards ?? []).filter((p) =>
          isCreature(p, deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))))
        if (creatures.length > 0) {
          return {
            decision: {
              type: 'chooseObjects',
              chooserSeatId: controller.id,
              prompt: "Trick Arrows (Net): choose target creature that can't block this turn.",
              min: 1,
              max: 1,
              options: creatures.map((p) => ({ id: p.id, name: String(p.name ?? 'Card').slice(0, 200), seatId: p.ownerSeatId ?? controller.id })),
            },
            state,
          }
        }
      } else if (mode === 'explosive') {
        const players = ctx.seats.filter((s) => !s.isEliminated)
        if (players.length > 0) {
          return {
            decision: {
              type: 'chooseOption',
              chooserSeatId: controller.id,
              prompt: 'Trick Arrows (Explosive): choose target player to deal 2 damage.',
              options: players.map((s) => ({ value: `seat:${s.id}`, label: `Seat ${s.id}` })),
            },
            state,
          }
        }
      } else if (mode === 'boomerang') {
        if ((controller.handCards ?? []).length > 0) {
          return {
            decision: {
              type: 'chooseObjects',
              chooserSeatId: controller.id,
              prompt: 'Trick Arrows (Boomerang): discard a card, then draw a card.',
              min: 1,
              max: 1,
              options: controller.handCards.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: controller.id })),
            },
            state,
          }
        }
        if ((controller.mainDeck ?? []).length > 0) {
          const card = controller.mainDeck.pop()
          controller.deckCount = controller.mainDeck.length
          controller.handCards.push(card)
          controller.handCount = controller.handCards.length
          ctx.events.push({ type: 'card-drawn', seatId: controller.id, cardId: card.id })
        }
      }
      state.index += 1
    }
    return undefined
  },
  describe: () => 'resolve Hawkeye Trick Arrows chosen modes',
})

// ---------------------------------------------------------------------------
// 11. Gluntch, the Bestower (#7): choose 3 distinct players sequentially
// ---------------------------------------------------------------------------
const p64fGluntchEndStep = defineAdaptedOp({
  op: 'p64fGluntchEndStep',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const liveSeats = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id)
    if (liveSeats.length === 0) return undefined

    const state = resume.state ? { ...resume.state } : { step: 'p1', chosenIds: [] }

    if (state.step === 'p1') {
      if (resume.stage !== 'p1Chosen') {
        return {
          suspend: {
            stage: 'p1Chosen',
            state,
            decision: {
              kind: 'choosePlayer',
              chooserSeatId: controller.id,
              prompt: 'Gluntch, the Bestower: choose a player to put two +1/+1 counters on a creature they control.',
              seatIds: liveSeats.map((s) => s.id),
            },
          },
        }
      }
      const p1Id = Number.isSafeInteger(resume.answer?.seatId) ? resume.answer.seatId : liveSeats[0].id
      const p1 = ctx.seats.find((s) => s.id === p1Id && !s.isEliminated)
      const nextState = { step: 'p1Creature', chosenIds: [p1Id], p1Id }
      const creatures = (p1?.battlefieldCards ?? []).filter((c) =>
        isCreature(c, deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
      if (creatures.length > 0) {
        return {
          suspend: {
            stage: 'p1CreatureChosen',
            state: nextState,
            decision: {
              kind: 'chooseObjects',
              chooserSeatId: p1.id,
              prompt: 'Gluntch, the Bestower: choose a creature you control to get two +1/+1 counters.',
              min: 1,
              max: 1,
              cardIds: creatures.map((c) => c.id),
            },
          },
        }
      }
      state.step = 'p2'
      state.chosenIds = [p1Id]
    }

    if (state.step === 'p1Creature') {
      const p1 = ctx.seats.find((s) => s.id === state.p1Id && !s.isEliminated)
      const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : null
      const target = p1 && pickedId ? findBattlefieldCard(ctx.seats, pickedId) : null
      if (target && target.seat.id === p1.id) {
        adjustPermanentCounterForRules(target.seat, target.card, '+1/+1', 2, ctx.events, ctx.turnState)
      }
      state.step = 'p2'
    }

    if (state.step === 'p2') {
      const rem2 = liveSeats.filter((s) => !state.chosenIds.includes(s.id))
      if (rem2.length === 0) return undefined
      if (resume.stage !== 'p2Chosen') {
        return {
          suspend: {
            stage: 'p2Chosen',
            state,
            decision: {
              kind: 'choosePlayer',
              chooserSeatId: controller.id,
              prompt: 'Gluntch, the Bestower: choose a second player to draw a card.',
              seatIds: rem2.map((s) => s.id),
            },
          },
        }
      }
      const p2Id = Number.isSafeInteger(resume.answer?.seatId) ? resume.answer.seatId : rem2[0].id
      state.chosenIds = [...state.chosenIds, p2Id]
      state.p2Id = p2Id
      state.step = 'p2Draw'
    }

    if (state.step === 'p2Draw') {
      const drawRes = runResumableDrawBatch(ctx, [{ seatId: state.p2Id, amount: 1 }], resume, {
        outerState: { step: 'p2Draw', chosenIds: state.chosenIds, p2Id: state.p2Id },
      })
      if (drawRes.decision) return drawRes
      state.step = 'p3'
      delete state.p2Id
      delete state.__replDraw
    }

    if (state.step === 'p3') {
      const rem3 = liveSeats.filter((s) => !state.chosenIds.includes(s.id))
      if (rem3.length === 0) return undefined
      if (resume.stage !== 'p3Chosen') {
        return {
          suspend: {
            stage: 'p3Chosen',
            state,
            decision: {
              kind: 'choosePlayer',
              chooserSeatId: controller.id,
              prompt: 'Gluntch, the Bestower: choose a third player to create two Treasure tokens.',
              seatIds: rem3.map((s) => s.id),
            },
          },
        }
      }
      const p3Id = Number.isSafeInteger(resume.answer?.seatId) ? resume.answer.seatId : rem3[0].id
      const p3 = ctx.seats.find((s) => s.id === p3Id && !s.isEliminated)
      if (p3) {
        createP64fTokens(ctx, p3, {
          name: 'Treasure',
          typeLine: 'Token Artifact — Treasure',
          colors: [],
          keywords: [],
          oracleText: '{T}, Sacrifice this token: Add one mana of any color.',
        }, 2)
      }
    }
    return undefined
  },
  describe: () => 'Gluntch sequential three-player choice resolution',
})

// ---------------------------------------------------------------------------
// 9. Haktos the Unscarred (#72): choose 2, 3, or 4 at random on entry
// ---------------------------------------------------------------------------
const p64fHaktosRandomEntry = defineAdaptedOp({
  op: 'p64fHaktosRandomEntry',
  fields: {
    card: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const choices = [2, 3, 4]
    const picked = choices[randomInt(choices.length)]
    const card = getEntryOrSourceCard(ctx, step.card)
    if (card) card.chosenNumber = picked
    ctx.events.push({
      type: 'random-number-chosen',
      seatId: ctx.stackObject.controllerSeatId,
      cardId: card?.id ?? ctx.stackObject.sourceCardId,
      value: picked,
    })
    return undefined
  },
  describe: () => 'choose 2, 3, or 4 at random and record chosenNumber',
})

// ---------------------------------------------------------------------------
// 15. Master of Predicaments (#54): hidden hand card guess MV > 4
// ---------------------------------------------------------------------------
const p64fMasterOfPredicaments = defineAdaptedOp({
  op: 'p64fMasterOfPredicaments',
  decides: true,
  fields: {
    damagedPlayer: PLAYER_REF,
    bind: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const damaged = resolvePlayer(ctx, step.damagedPlayer)
    if (!controller || !damaged) return undefined
    const hand = controller.handCards ?? []
    if (hand.length === 0) return undefined

    const state = resume.state ? { ...resume.state } : { chosenCardId: null }

    if (resume.stage !== 'cardChosen' && resume.stage !== 'guessed') {
      return {
        suspend: {
          stage: 'cardChosen',
          state,
          decision: {
            kind: 'chooseCards',
            chooserSeatId: controller.id,
            prompt: 'Master of Predicaments: choose a card in your hand (hidden from opponent).',
            min: 1,
            max: 1,
            cards: hand.map((c) => ({ cardId: c.id, name: c.name, typeLine: c.type_line, zone: 'hand', ownerSeatId: controller.id })),
          },
        },
      }
    }

    if (resume.stage === 'cardChosen') {
      const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : hand[0].id
      state.chosenCardId = pickedId
      return {
        suspend: {
          stage: 'guessed',
          state,
          decision: {
            kind: 'chooseOption',
            chooserSeatId: damaged.id,
            prompt: "Master of Predicaments: guess whether the chosen card's mana value is greater than 4.",
            options: [
              { value: 'greater', label: 'Greater than 4' },
              { value: 'notGreater', label: '4 or less' },
            ],
          },
        },
      }
    }

    const chosen = (controller.handCards ?? []).find((c) => c.id === state.chosenCardId)
    if (!chosen) return undefined
    const mv = Number.isSafeInteger(chosen.cmc) ? chosen.cmc : 0
    const isGreater = mv > 4
    const guessedGreater = resume.answer?.value === 'greater'
    ctx.events.push({
      type: 'cards-revealed',
      seatId: controller.id,
      cardIds: [chosen.id],
      cardNames: [chosen.name],
    })
    if (isGreater !== guessedGreater) {
      // Guessed wrong: bind card so the following `offerCast` step lets controller cast it free.
      const isLand = /\bLand\b/i.test(String(chosen.type_line ?? '').split('//', 1)[0])
      if (!isLand) {
        ctx.bindings[step.bind] = [{ cardId: chosen.id, seatId: controller.id, zone: 'hand' }]
      }
    }
    return undefined
  },
  describe: () => 'Master of Predicaments hidden card choice and MV > 4 guess',
})

// ---------------------------------------------------------------------------
// 26. Bamboozling Beeble (#60): next die roll extra die + chooser ignores one
// ---------------------------------------------------------------------------
const p64fNextDieRollExtraIgnore = defineAdaptedOp({
  op: 'p64fNextDieRollExtraIgnore',
  fields: {
    player: PLAYER_REF,
  },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.player)
    if (!target) return undefined
    addPlayerEffect(ctx.turnState, {
      kind: 'nextDieRollExtraIgnore',
      seatId: target.id,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId,
      expires: 'endOfTurnOrUse',
      createdTurnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => 'next time target player rolls 1+ dice this turn, roll +1 and you choose one to ignore',
})

const p64fRevealSecretChoice = defineAdaptedOp({
  op: 'p64fRevealSecretChoice',
  fields: {
    bind: optional(BINDING_NAME),
    emissaryCheckStackSlot: optional(string({ maxLength: 64 })),
    killerTargetSlot: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
    const lki = getSourceLki(ctx)
    const secret = live?.secretChoice ?? lki?.card?.secretChoice ?? ctx.stackObject?.cardSnapshot?.secretChoice
    if (!secret) {
      if (step.bind && step.emissaryCheckStackSlot) ctx.bindings[step.bind] = { value: 0 }
      return undefined
    }
    if (live?.secretChoice) live.secretChoice = { ...live.secretChoice, revealed: true }
    if (secret.kind === 'opponent' && live) live.chosenOpponentSeatId = secret.value
    ctx.events.push({
      type: 'secret-choice-revealed',
      seatId: ctx.stackObject.controllerSeatId,
      cardId: ctx.stackObject.sourceCardId,
      kind: secret.kind,
      value: secret.value,
    })

    // #22 A Killer Among Us: if target attacking creature token has chosen creature type, +3 +1/+1 counters & deathtouch UEOT
    if (step.killerTargetSlot) {
      const targetId = ctx.stackObject?.[step.killerTargetSlot] ?? ctx.stackObject?.targets?.[0]?.cardId
      const targetFound = typeof targetId === 'string' ? findBattlefieldCard(ctx.seats, targetId) : null
      if (targetFound && targetFound.card.isToken === true && typeof secret.value === 'string') {
        const chars = deriveCardCharacteristics(targetFound.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (hasCreatureSubtype(targetFound.card, secret.value, chars)) {
          adjustPermanentCounterForRules(targetFound.seat, targetFound.card, '+1/+1', 3, ctx.events, ctx.turnState)
          pushContinuous(ctx, {
            sourceCardId: ctx.stackObject.sourceCardId,
            controllerSeatId: ctx.stackObject.controllerSeatId,
            targetCardId: targetFound.card.id,
            targetBattlefieldExits: targetFound.card.battlefieldExits ?? 0,
            layer: 'ability',
            duration: 'untilEndOfTurn',
            createdTurnNumber: ctx.turnState.turnNumber,
            operation: { type: 'addKeyword', keyword: 'Deathtouch' },
          })
        }
      }
      return undefined
    }

    // #23 Emissary of Grudges: check if targeted stack object is controlled by chosen opponent & targets you or a permanent you control
    if (step.emissaryCheckStackSlot) {
      const targetStackId = ctx.stackObject?.[step.emissaryCheckStackSlot] ?? ctx.stackObject?.targets?.[0]?.stackObjectId
      const targetObj = (ctx.turnState.stack ?? []).find((item) => item.id === targetStackId)
      const controllerId = ctx.stackObject.controllerSeatId
      const controlledByChosen = Boolean(targetObj && targetObj.controllerSeatId === secret.value)
      const targetsYouOrYours = Boolean(targetObj && (targetObj.targets ?? []).some((t) => {
        if (Number.isSafeInteger(t?.seatId) && t.seatId === controllerId) return true
        if (typeof t?.cardId === 'string') {
          const perm = findBattlefieldCard(ctx.seats, t.cardId)
          if (perm && perm.seat.id === controllerId) return true
        }
        return false
      }))
      if (step.bind) ctx.bindings[step.bind] = { value: controlledByChosen && targetsYouOrYours ? 1 : 0 }
      return undefined
    }

    if (step.bind) {
      ctx.bindings[step.bind] = secret.kind === 'opponent'
        ? { seatId: secret.value }
        : { value: secret.value }
    }
    return undefined
  },
  describe: () => 'reveal secret choice recorded on source permanent',
})

// ---------------------------------------------------------------------------
// 28. Scrambleverse (#73): assign each nonland permanent to a random player, untap all
// ---------------------------------------------------------------------------
const p64fScrambleverse = defineAdaptedOp({
  op: 'p64fScrambleverse',
  fields: {},
  execute(ctx) {
    const live = (ctx.seats ?? []).filter((s) => s && !s.isEliminated && s.resumeToken)
    if (live.length === 0) return undefined
    const assignments = []
    for (const seat of live) {
      for (const card of [...(seat.battlefieldCards ?? [])]) {
        const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (/\bLand\b/i.test(String(chars.typeLine ?? card.type_line ?? '').split(/\s+[—-]/, 1)[0])) continue
        const recipient = live[randomInt(live.length)]
        assignments.push({ card, fromSeat: seat, toSeat: recipient })
      }
    }
    for (const { card, fromSeat, toSeat } of assignments) {
      transferLastingControl(ctx, card, fromSeat, toSeat, { untap: true })
    }
    return undefined
  },
  describe: () => 'randomly redistribute all nonland permanents and untap them',
})

// ---------------------------------------------------------------------------
// 10. Secret choice & reveal (#22 A Killer Among Us, #23 Emissary of Grudges,
//     #24 Guardian Archon, #25 Stalking Leonin)
// ---------------------------------------------------------------------------
const p64fSecretChoice = defineAdaptedOp({
  op: 'p64fSecretChoice',
  decides: true,
  fields: {
    choiceKind: literal('opponent', 'creatureTypeOptions'),
    options: optional(arrayOf(string({ maxLength: 40 }))),
    prompt: optional(string({ maxLength: 200 })),
    card: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const targetCard = getEntryOrSourceCard(ctx, step.card)
    if (!targetCard) return undefined

    if (step.choiceKind === 'opponent') {
      const opps = ctx.seats.filter((s) => s.id !== controller.id && !s.isEliminated && s.resumeToken)
      if (opps.length === 0) return undefined
      if (resume.stage !== 'chosen') {
        return {
          suspend: {
            stage: 'chosen',
            decision: {
              kind: 'choosePlayer',
              chooserSeatId: controller.id,
              prompt: step.prompt ?? 'Secretly choose an opponent.',
              seatIds: opps.map((s) => s.id),
            },
          },
        }
      }
      const chosenId = Number.isSafeInteger(resume.answer?.seatId) ? resume.answer.seatId : opps[0].id
      targetCard.secretChoice = {
        kind: 'opponent',
        value: chosenId,
        ownerSeatId: controller.id,
        revealed: false,
      }
      return undefined
    }

    const opts = Array.isArray(step.options) && step.options.length > 0 ? step.options : ['Human', 'Merfolk', 'Goblin']
    if (resume.stage !== 'chosen') {
      return {
        suspend: {
          stage: 'chosen',
          decision: {
            kind: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: step.prompt ?? 'Secretly choose one.',
            options: opts.map((v) => ({ value: v, label: v })),
          },
        },
      }
    }
    const chosenVal = typeof resume.answer?.value === 'string' && opts.includes(resume.answer.value) ? resume.answer.value : opts[0]
    targetCard.secretChoice = {
      kind: 'creatureType',
      value: chosenVal,
      ownerSeatId: controller.id,
      revealed: false,
    }
    return undefined
  },
  describe: () => 'record a secret choice on the source permanent',
})

const p64fStickTogether = defineAdaptedOp({
  op: 'p64fStickTogether',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const ordered = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id)
    const state = resume.state
      ? { ...resume.state, keptBySeat: { ...resume.state.keptBySeat } }
      : { seatIds: ordered.map((s) => s.id), seatIdx: 0, roleIdx: 0, keptBySeat: {} }

    if (resume.stage === 'rolePicked') {
      const sid = state.seatIds[state.seatIdx]
      const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : null
      if (typeof pickedId === 'string') {
        state.keptBySeat[sid] = [...(state.keptBySeat[sid] ?? []), pickedId]
      }
      state.roleIdx += 1
      if (state.roleIdx >= PARTY_ROLES.length) {
        state.seatIdx += 1
        state.roleIdx = 0
      }
    }

    while (state.seatIdx < state.seatIds.length) {
      const sid = state.seatIds[state.seatIdx]
      const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
      const kept = new Set(state.keptBySeat[sid] ?? [])
      const role = PARTY_ROLES[state.roleIdx]
      const eligible = (seat?.battlefieldCards ?? []).filter((c) => {
        if (kept.has(c.id)) return false
        const chars = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return isCreature(c, chars) && hasCreatureSubtype(c, role, chars)
      })
      if (eligible.length === 0) {
        state.roleIdx += 1
        if (state.roleIdx >= PARTY_ROLES.length) {
          state.seatIdx += 1
          state.roleIdx = 0
        }
        continue
      }
      return {
        suspend: {
          stage: 'rolePicked',
          state,
          decision: {
            kind: 'chooseObjects',
            chooserSeatId: sid,
            prompt: `Stick Together: choose up to one ${role} you control for your party.`,
            min: 0,
            max: 1,
            cardIds: eligible.map((c) => c.id),
          },
        },
      }
    }

    for (const sid of state.seatIds) {
      const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
      if (!seat) continue
      if (opponentsProhibitDiscardOrSacrifice(ctx.seats, ctx.turnState, seat.id, ctx.stackObject.controllerSeatId, getCardRuleDefinition)) continue
      if (opponentsProhibitSacrificeOnly(ctx.seats, ctx.turnState, seat.id, ctx.stackObject.controllerSeatId, cardHasRule)) continue
      const kept = new Set(state.keptBySeat[sid] ?? [])
      const toSac = (seat.battlefieldCards ?? []).filter((c) => {
        if (kept.has(c.id)) return false
        const chars = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return isCreature(c, chars) && canSacrificePermanentForRules(ctx.seats, c.id)
      })
      for (const card of toSac) {
        const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, card.id)
        if (sacrificed?.event) ctx.events.push(sacrificed.event)
      }
    }
    return undefined
  },
  describe: () => 'each player chooses a party and sacrifices remaining creatures',
})

export const CHOICES_SECRET_AND_MODES_OPS = [
  p64eDiscipleCaelusNin,
  p64eHawkeyeResolveModes,
  p64fGluntchEndStep,
  p64fHaktosRandomEntry,
  p64fMasterOfPredicaments,
  p64fNextDieRollExtraIgnore,
  p64fRevealSecretChoice,
  p64fScrambleverse,
  p64fSecretChoice,
  p64fStickTogether,
]
