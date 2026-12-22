// Comprehensive Rules domain effect operations: spells-casting.

import { getCardSpell } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { copySpellForRules, replaceStackTargetReference } from '../../../rules-stack/rules-stack-copies.mjs'
import { destroyPermanentForRules, getRuntimeArray } from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { inferTargetsFromInstructions, isLegalTarget } from '../../../rules-targeting.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { addSenTripletsLock } from '../../domains/choices-and-players.mjs'
import { parsePrintedManaCost } from '../../domains/cost-and-static-modifiers.mjs'
import { applyTextChangesToDefinition, normalizeTextChange } from '../../domains/layers-and-text.mjs'
import { recordAbeyanceLock } from '../../domains/zone-statics-and-locks.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  isPermanentTypeLine,
  permanentTypeOf,
  readBoundString,
  seatsInTurnOrder,
  sharesCardType,
} from './op-context-helpers.mjs'
import { randomUUID } from 'node:crypto'

function putExiledIdsOnBottomRandom(seats, defaultActor, exiledIds) {
  const byOwner = new Map()
  for (const id of exiledIds) {
    for (const seat of seats) {
      const idx = (seat.exileCards ?? []).findIndex((c) => c.id === id)
      if (idx >= 0) {
        const [card] = seat.exileCards.splice(idx, 1)
        seat.exileCount = seat.exileCards.length
        const ownerId = card.ownerSeatId ?? defaultActor.id
        if (!byOwner.has(ownerId)) byOwner.set(ownerId, [])
        byOwner.get(ownerId).push(card)
        break
      }
    }
  }
  for (const [ownerId, cards] of byOwner.entries()) {
    const owner = seats.find((s) => s.id === ownerId) ?? defaultActor
    for (let i = cards.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1)
      ;[cards[i], cards[j]] = [cards[j], cards[i]]
    }
    owner.mainDeck ??= []
    for (const c of cards) owner.mainDeck.unshift(c)
    owner.deckCount = owner.mainDeck.length
  }
}

function retargetClonedSpell(seats, copy, oldTarget, newTarget) {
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
  if (oldCardId && newCardId) {
    replaceStackTargetReference(copy.instructions, 'targetCardId', oldCardId, newCardId)
    replaceStackTargetReference(copy.instructions, 'cardId', oldCardId, newCardId)
  } else if (oldSeatId !== null && newSeatId !== null) {
    replaceStackTargetReference(copy.instructions, 'targetSeatId', oldSeatId, newSeatId)
    replaceStackTargetReference(copy.instructions, 'seatId', oldSeatId, newSeatId)
  } else if (oldCardId && newSeatId !== null) {
    // Switching from card target to player target
    for (const inst of copy.instructions ?? []) {
      if (inst && inst.targetCardId === oldCardId) {
        delete inst.targetCardId
        inst.targetSeatId = newSeatId
      }
    }
  } else if (oldSeatId !== null && newCardId) {
    // Switching from player target to card target
    for (const inst of copy.instructions ?? []) {
      if (inst && inst.targetSeatId === oldSeatId) {
        delete inst.targetSeatId
        inst.targetCardId = newCardId
      }
    }
  }
}

// ============================================================================
// 9. p65cExileUntilCast — Possibility Storm, Ryan Sinclair, Tibalt's Trickery,
//    Wild Magic Surge
// ============================================================================
const p65cExileUntilCast = defineOp({
  op: 'p65cExileUntilCast',
  decides: true,
  fields: {
    mode: literal('possibilityStorm', 'ryanSinclair', 'tibaltsTrickery', 'wildMagicSurge'),
    stackObjectId: optional(string({ maxLength: 64 })),
    targetCardId: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step, resume = {}) {
    if (step.mode === 'wildMagicSurge') {
      const target = findBattlefieldCard(ctx.seats, step.targetCardId)
      if (!target) return undefined
      const controller = target.seat
      const targetChars = deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const targetTypeLine = targetChars?.typeLine ?? target.card.type_line ?? ''
      const destroyed = destroyPermanentForRules(ctx.seats, ctx.turnState, target.card.id, ctx.events)
      if (!destroyed) return undefined
      const deck = controller.mainDeck ?? []
      const revealed = []
      let found = null
      while (deck.length > 0) {
        const card = deck.pop()
        const front = String(card.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
        const isPermanent = /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(front)
        if (isPermanent && sharesCardType(card.type_line, targetTypeLine)) {
          found = card
          break
        }
        revealed.push(card)
      }
      controller.deckCount = deck.length
      if (found) {
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, found, ctx.events, 'library')
      }
      // Put rest on bottom of library in a random order
      for (let i = revealed.length - 1; i > 0; i -= 1) {
        const j = randomInt(i + 1)
        ;[revealed[i], revealed[j]] = [revealed[j], revealed[i]]
      }
      for (const c of revealed) deck.unshift(c)
      controller.deckCount = deck.length
      return undefined
    }

    if (!resume.state) {
      let actor = null
      let matchFn = null
      let extraExiledIds = []
      let maxManaValue = null

      if (step.mode === 'possibilityStorm') {
        const stack = getRuntimeArray(ctx.turnState, 'stack')
        const spellId = step.stackObjectId ?? ctx.stackObject?.eventStackObjectId
        const idx = stack.findIndex((item) => item.id === spellId && item.kind === 'spell')
        if (idx < 0) return undefined
        const [spell] = stack.splice(idx, 1)
        actor = ctx.seats.find((s) => s.id === spell.controllerSeatId && !s.isEliminated)
        if (!actor || !spell.cardSnapshot) return undefined
        const origTypeLine = spell.cardSnapshot.type_line ?? ''
        if (spell.spellCopy !== true) {
          const owner = ctx.seats.find((s) => s.id === (spell.cardSnapshot.ownerSeatId ?? actor.id)) ?? actor
          owner.exileCards ??= []
          linkExiledCard(spell.cardSnapshot, ctx.stackObject)
          owner.exileCards.push(spell.cardSnapshot)
          owner.exileCount = owner.exileCards.length
          extraExiledIds.push(spell.cardSnapshot.id)
          ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: spell.cardSnapshot.id, cardName: spell.cardSnapshot.name })
        }
        matchFn = (card) => sharesCardType(card.type_line, origTypeLine)
      } else if (step.mode === 'ryanSinclair') {
        actor = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
        if (!actor) return undefined
        const ryan = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
          ?? (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === ctx.stackObject.sourceCardId)?.card
        const chars = ryan ? deriveCardCharacteristics(ryan, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState) : null
        maxManaValue = Math.max(0, Number(chars?.power ?? ryan?.power ?? 0) || 0)
        matchFn = (card) => !/\bLand\b/i.test(String(card.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0])
      } else if (step.mode === 'tibaltsTrickery') {
        const stack = getRuntimeArray(ctx.turnState, 'stack')
        const spellId = step.stackObjectId
        const idx = stack.findIndex((item) => item.id === spellId && item.kind === 'spell')
        if (idx < 0) return undefined
        const [spell] = stack.splice(idx, 1)
        actor = ctx.seats.find((s) => s.id === spell.controllerSeatId && !s.isEliminated)
        if (!actor) return undefined
        const counteredName = spell.cardSnapshot?.name ?? ''
        if (spell.spellCopy !== true && spell.cardSnapshot) {
          const owner = ctx.seats.find((s) => s.id === (spell.cardSnapshot.ownerSeatId ?? actor.id)) ?? actor
          putCardIntoGraveyard(owner, spell.cardSnapshot, { from: 'stack', seats: ctx.seats, turnState: ctx.turnState })
        }
        ctx.events.push({ type: 'spell-countered', stackObjectId: spell.id, seatId: actor.id, cardName: counteredName })
        // Choose 1, 2, or 3 at random and mill that many cards
        const millCount = randomInt(3) + 1
        const deck = actor.mainDeck ?? []
        const milled = []
        for (let i = 0; i < millCount && deck.length > 0; i += 1) {
          const top = deck.pop()
          if (top) {
            putCardIntoGraveyard(actor, top, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
            milled.push(top.id)
          }
        }
        actor.deckCount = deck.length
        if (milled.length > 0) ctx.events.push({ type: 'cards-milled', seatId: actor.id, count: milled.length, milledCardIds: milled })
        matchFn = (card) => {
          const front = String(card.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
          return !/\bLand\b/i.test(front) && card.name !== counteredName
        }
      }

      if (!actor || !matchFn) return undefined
      const deck = actor.mainDeck ?? []
      const exiledIds = [...extraExiledIds]
      let hitCard = null
      while (deck.length > 0) {
        const top = deck.pop()
        if (!top) break
        top.ownerSeatId ??= actor.id
        actor.exileCards ??= []
        linkExiledCard(top, ctx.stackObject)
        actor.exileCards.push(top)
        actor.exileCount = actor.exileCards.length
        exiledIds.push(top.id)
        ctx.events.push({ type: 'card-exiled', seatId: actor.id, cardId: top.id, cardName: top.name })
        if (matchFn(top)) {
          hitCard = top
          break
        }
      }
      actor.deckCount = deck.length

      const canCastHit = Boolean(hitCard && (maxManaValue === null || (Number(hitCard.cmc) || 0) <= maxManaValue)
        && !/\bLand\b/i.test(String(hitCard.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]))
      if (!canCastHit) {
        putExiledIdsOnBottomRandom(ctx.seats, actor, exiledIds)
        return undefined
      }
      return {
        decision: {
          type: 'yesNo',
          chooserSeatId: actor.id,
          prompt: `Cast ${hitCard.name} without paying its mana cost?`,
          yesLabel: `Cast ${hitCard.name}`,
          noLabel: 'Decline',
        },
        state: { actorSeatId: actor.id, hitCardId: hitCard.id, exiledIds },
      }
    }

    const actor = ctx.seats.find((s) => s.id === resume.state.actorSeatId && !s.isEliminated)
    if (!actor) return undefined
    let remainingIds = [...resume.state.exiledIds]
    if (resume.answer?.value === 'yes') {
      const idx = (actor.exileCards ?? []).findIndex((c) => c.id === resume.state.hitCardId)
      if (idx >= 0) {
        const [card] = actor.exileCards.splice(idx, 1)
        actor.exileCount = actor.exileCards.length
        remainingIds = remainingIds.filter((id) => id !== card.id)
        // Put the real card onto the stack as a free cast
        const permType = permanentTypeOf(card.type_line)
        const spellDef = !permType ? getCardSpell(card) : null
        const instructions = !permType ? structuredClone(spellDef?.effect ?? spellDef?.instructions ?? []) : []
        const targets = !permType ? inferTargetsFromInstructions(instructions) : []
        const stackItem = {
          id: randomUUID(),
          kind: 'spell',
          controllerSeatId: actor.id,
          ownerSeatId: card.ownerSeatId ?? actor.id,
          sourceCardId: card.id,
          sourceZone: 'exile',
          label: card.name,
          cardSnapshot: card,
          instructions,
          targets,
          ...(permType ? { permanentType: permType } : {}),
          castWithoutPayingManaCost: true,
          freeCast: true,
          ...(targets.length > 0 ? { copyTargetSelectionPending: true, copyTargetIndex: 0 } : {}),
        }
        getRuntimeArray(ctx.turnState, 'stack').push(stackItem)
        ctx.events.push({
          type: 'spell-cast',
          seatId: actor.id,
          cardId: card.id,
          cardName: card.name,
          typeLine: card.type_line ?? '',
          manaValue: Number.isSafeInteger(card.cmc) ? card.cmc : 0,
          fromZone: 'exile',
          stackObjectId: stackItem.id,
        })
      }
    }
    putExiledIdsOnBottomRandom(ctx.seats, actor, remainingIds)
    return undefined
  },
  describe: () => 'exile or reveal until matching card, optionally cast or put onto battlefield, rest on bottom',
})

// ---------------------------------------------------------------------------
// 9. Extract Brain (#14): target opponent chooses X cards from hand; bind them for look + offerCast
// ---------------------------------------------------------------------------
const p65dExtractBrainChoose = defineOp({
  op: 'p65dExtractBrainChoose',
  decides: true,
  fields: {
    targetPlayer: PLAYER_REF,
    amount: QUANTITY,
    bind: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const opp = resolvePlayer(ctx, step.targetPlayer)
    if (!opp) {
      ctx.bindings[step.bind] = []
      return undefined
    }
    const hand = opp.handCards ?? []
    const xVal = Math.max(0, evaluateQuantity(ctx, step.amount) || 0)
    const count = Math.min(xVal, hand.length)
    if (count === 0) {
      ctx.bindings[step.bind] = []
      return undefined
    }
    if (count === hand.length) {
      ctx.bindings[step.bind] = hand.map((c) => ({ cardId: c.id, seatId: opp.id }))
      ctx.events.push({ type: 'cards-looked-at', seatId: ctx.stackObject.controllerSeatId, ownerSeatId: opp.id, cardIds: hand.map((c) => c.id) })
      return undefined
    }
    if (resume.state) {
      const pickedIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
      const valid = pickedIds.filter((id) => hand.some((c) => c.id === id)).slice(0, count)
      ctx.bindings[step.bind] = valid.map((cardId) => ({ cardId, seatId: opp.id }))
      ctx.events.push({ type: 'cards-looked-at', seatId: ctx.stackObject.controllerSeatId, ownerSeatId: opp.id, cardIds: valid })
      return undefined
    }
    return {
      decision: {
        type: 'chooseObjects',
        chooserSeatId: opp.id,
        prompt: `Choose ${count} card${count === 1 ? '' : 's'} from your hand for Extract Brain.`,
        min: count,
        max: count,
        options: hand.map((c) => ({ id: c.id, name: c.name, seatId: opp.id })),
      },
      state: { count },
    }
  },
  describe: () => 'target opponent chooses X cards from their hand to be looked at and offered for free cast',
})

// ---------------------------------------------------------------------------
// 16. Retraced Image (#24): reveal card in hand, put onto BF if same name as a permanent
// ---------------------------------------------------------------------------
const p65dRetracedImage = defineOp({
  op: 'p65dRetracedImage',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const hand = controller.handCards ?? []
    if (hand.length === 0) return undefined
    if (resume.state) {
      const cardId = resume.answer?.value
      const idx = hand.findIndex((c) => c.id === cardId)
      if (idx < 0) return undefined
      const card = hand[idx]
      notePublicReveals(ctx.turnState, controller.id, [card])
      ctx.events.push({ type: 'cards-revealed', seatId: controller.id, cardIds: [card.id] })
      const needle = String(card.name ?? '').trim().toLowerCase()
      const matchesPermanent = needle && (ctx.seats ?? []).some((s) => !s.isEliminated && (s.battlefieldCards ?? []).some((p) => {
        if (p.faceDown === true) return false
        const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return String(ch?.name ?? p.name ?? '').trim().toLowerCase() === needle
      }))
      if (matchesPermanent && isPermanentTypeLine(card.type_line)) {
        hand.splice(idx, 1)
        controller.handCount = hand.length
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'hand')
      }
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Reveal a card in your hand for Retraced Image.',
        options: hand.map((c) => ({ value: c.id, label: c.name })),
      },
      state: { phase: 'reveal' },
    }
  },
  describe: () => 'reveal a card in hand and put it onto the battlefield if it shares a name with a permanent',
})

// ---------------------------------------------------------------------------
// 44. Sen Triplets (#69): lock target opponent out of spells/abilities, reveal hand, allow play/cast from their hand
// ---------------------------------------------------------------------------
const p65dSenTriplets = defineOp({
  op: 'p65dSenTriplets',
  fields: { targetPlayer: PLAYER_REF },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.targetPlayer)
    if (!target) return undefined
    addSenTripletsLock(ctx.turnState, ctx.stackObject.controllerSeatId, target.id)
    const hand = target.handCards ?? []
    notePublicReveals(ctx.turnState, target.id, hand)
    ctx.events.push({ type: 'hand-revealed', seatId: target.id, cardIds: hand.map((c) => c.id) })
    return undefined
  },
  describe: () => 'lock target opponent out of spells/abilities, reveal their hand, allow playing lands/casting spells from it',
})

const p65dZevlorResolve = defineOp({
  op: 'p65dZevlorResolve',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const origStackId = ctx.stackObject?.zevlorSpellStackObjectId
    const origOppSeatId = ctx.stackObject?.zevlorOriginalOpponentSeatId
    const origSpell = (ctx.turnState.stack ?? []).find((s) => s.id === origStackId)
      ?? (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e?.stackObject?.id === origStackId)?.stackObject
    if (!origSpell) return undefined
    const origTarget = (origSpell.targets ?? [])[0]
    if (!origTarget) return undefined
    const declaredTarget = (origSpell.instructions ?? []).flatMap((ins) => ins?.targets ?? [])[0] ?? {}
    const reqBase = { ...declaredTarget, ...origTarget }
    const otherOpps = seatsInTurnOrder(ctx, controllerSeatId).filter((s) => s.id !== controllerSeatId && s.id !== origOppSeatId)
    const st = resume.state ? structuredClone(resume.state) : { oppIds: otherOpps.map((o) => o.id), idx: 0 }

    const copyForTarget = (targetSpec) => {
      const stack = getRuntimeArray(ctx.turnState, 'stack')
      const before = new Set(stack.map((i) => i.id))
      copySpellForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        sourceStackObjectId: origStackId,
        count: 1,
        chooseNewTargets: false,
      }, ctx.events)
      const created = stack.find((i) => !before.has(i.id))
      if (!created) return
      retargetClonedSpell(ctx.seats, created, origTarget, targetSpec)
    }

    if (resume.state) {
      const val = resume.answer?.value
      if (typeof val === 'string') {
        if (val.startsWith('seat:')) {
          copyForTarget({ seatId: Number(val.slice(5)) })
        } else if (val.startsWith('card:')) {
          copyForTarget({ cardId: val.slice(5) })
        }
      }
      st.idx += 1
    }

    while (st.idx < st.oppIds.length) {
      const opp = ctx.seats.find((s) => s.id === st.oppIds[st.idx] && !s.isEliminated)
      if (!opp) {
        st.idx += 1
        continue
      }
      const choices = []
      const seatReq = { ...reqBase, cardId: undefined, seatId: opp.id }
      if (reqBase.requirePlayer || reqBase.requireAnyDamageTarget || reqBase.requireOpponent || reqBase.seatId !== undefined) {
        if (isLegalTarget(ctx.seats, ctx.turnState, seatReq, controllerSeatId, origSpell.cardSnapshot, 'spell')) {
          choices.push({ value: `seat:${opp.id}`, label: opp.name ?? `Player ${opp.id}` })
        }
      }
      if (reqBase.requirePermanent || reqBase.requireCreature || reqBase.requireAnyDamageTarget || reqBase.cardId !== undefined) {
        for (const perm of opp.battlefieldCards ?? []) {
          const cardReq = { ...reqBase, seatId: undefined, cardId: perm.id }
          if (isLegalTarget(ctx.seats, ctx.turnState, cardReq, controllerSeatId, origSpell.cardSnapshot, 'spell')) {
            choices.push({ value: `card:${perm.id}`, label: `${perm.name} (${opp.name ?? `Player ${opp.id}`})` })
          }
        }
      }
      if (choices.length === 0) {
        st.idx += 1
        continue
      }
      if (choices.length === 1) {
        const val = choices[0].value
        if (val.startsWith('seat:')) copyForTarget({ seatId: Number(val.slice(5)) })
        else copyForTarget({ cardId: val.slice(5) })
        st.idx += 1
        continue
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: `Choose a target for Zevlor's copy targeting ${opp.name ?? `Player ${opp.id}`} or a permanent they control.`,
          options: choices,
        },
        state: st,
      }
    }
    return undefined
  },
  describe: () => 'for each other opponent choose them or a permanent they control and copy the spell targeting it',
})

// ---------------------------------------------------------------------------
// 36. #20 Ice Cave: check and pay target spell's mana cost (any other player)
// ---------------------------------------------------------------------------
const p65fCheckSpellManaCost = defineOp({
  op: 'p65fCheckSpellManaCost',
  fields: {
    player: PLAYER_REF,
    stackObjectId: string({ maxLength: 64 }),
    bindCanPay: BINDING_NAME,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const spell = (ctx.turnState.stack ?? []).find((item) => item.id === step.stackObjectId && item.kind === 'spell')
    if (!seat || !spell) { ctx.bindings[step.bindCanPay] = { value: 0 }; return undefined }
    const cost = parsePrintedManaCost(spell.cardSnapshot?.mana_cost ?? spell.cardSnapshot?.card_faces?.[0]?.mana_cost ?? '')
    const payment = getManaPayment(seat, cost, null, false, false, ctx.seats)
    ctx.bindings[step.bindCanPay] = { value: payment ? 1 : 0 }
    return undefined
  },
  describe: () => "check whether player can pay spell's mana cost",
})

const p65fPaySpellManaCost = defineOp({
  op: 'p65fPaySpellManaCost',
  fields: {
    player: PLAYER_REF,
    stackObjectId: string({ maxLength: 64 }),
    bindPaid: BINDING_NAME,
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const spell = (ctx.turnState.stack ?? []).find((item) => item.id === step.stackObjectId && item.kind === 'spell')
    if (!seat || !spell) { ctx.bindings[step.bindPaid] = { value: 0 }; return undefined }
    const cost = parsePrintedManaCost(spell.cardSnapshot?.mana_cost ?? spell.cardSnapshot?.card_faces?.[0]?.mana_cost ?? '')
    const payment = getManaPayment(seat, cost, null, false, false, ctx.seats)
    if (payment) {
      spendManaPayment(seat, payment)
      ctx.bindings[step.bindPaid] = { value: 1 }
    } else {
      ctx.bindings[step.bindPaid] = { value: 0 }
    }
    return undefined
  },
  describe: () => "pay spell's mana cost",
})

// ---------------------------------------------------------------------------
// 1. textChange (CR 612.1-612.4)
// ---------------------------------------------------------------------------
export const textChange = defineOp({
  op: 'textChange',
  fields: {
    kind: optional(literal('color', 'basicLandType', 'creatureType')),
    kindFrom: optional(BINDING_NAME),
    from: optional(string({ maxLength: 40 })),
    to: optional(string({ maxLength: 40 })),
    fromFrom: optional(BINDING_NAME),
    toFrom: optional(BINDING_NAME),
    objects: optional(OBJECT_SET),
    stackObject: optional(string({ maxLength: 64 })),
    duration: optional(literal('permanent', 'untilEndOfTurn')),
  },
  execute(ctx, step) {
    const kind = step.kind ?? readBoundString(ctx, step.kindFrom)
    const from = step.from ?? readBoundString(ctx, step.fromFrom)
    const to = step.to ?? readBoundString(ctx, step.toFrom)
    const normalized = normalizeTextChange({ kind, from, to })
    if (!normalized) return undefined
    const untilTurnNumber = step.duration === 'untilEndOfTurn' ? ctx.turnState.turnNumber : undefined

    // Target spell on the stack
    if (typeof step.stackObject === 'string' && step.stackObject.length > 0) {
      const spell = (ctx.turnState.stack ?? []).find((item) => item.id === step.stackObject && item.kind === 'spell')
      if (!spell) return undefined
      const entry = {
        kind: normalized.kind,
        from: normalized.from,
        to: normalized.to,
        ...(untilTurnNumber !== undefined ? { untilTurnNumber } : {}),
      }
      spell.textChangeEffects = [...(Array.isArray(spell.textChangeEffects) ? spell.textChangeEffects : []), entry]
      if (Array.isArray(spell.instructions)) {
        spell.instructions = applyTextChangesToDefinition(spell.instructions, [entry])
      }
      if (Array.isArray(spell.targets)) {
        spell.targets = applyTextChangesToDefinition(spell.targets, [entry])
      }
      ctx.events.push({ type: 'text-changed', stackObjectId: spell.id, kind: entry.kind, from: entry.from, to: entry.to })
      return undefined
    }

    // Target permanent(s) on the battlefield
    if (!step.objects) return undefined
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      const entry = {
        kind: normalized.kind,
        from: normalized.from,
        to: normalized.to,
        exits: Number.isSafeInteger(card.battlefieldExits) ? card.battlefieldExits : 0,
        ...(untilTurnNumber !== undefined ? { untilTurnNumber } : {}),
      }
      card.textChangeEffects = [...(Array.isArray(card.textChangeEffects) ? card.textChangeEffects : []), entry]
      ctx.events.push({ type: 'text-changed', cardId: card.id, seatId: seat.id, kind: entry.kind, from: entry.from, to: entry.to })
    }
    return undefined
  },
  describe: () => 'change the text of a spell or permanent',
})

// ============================================================================
// #49 Abeyance:
//     Until end of turn, target player can't cast instant or sorcery spells, and
//     that player can't activate abilities that aren't mana abilities.
// ============================================================================
const p65eAbeyance = defineOp({
  op: 'p65eAbeyance',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.player)
    if (!target || target.isEliminated) return undefined
    recordAbeyanceLock(ctx.turnState, target.id)
    return undefined
  },
  describe: () => 'lock target player from casting instants/sorceries and activating non-mana abilities EOT',
})

export const SPELLS_COST_AND_TEXT_CHANGE_OPS = [
  p65cExileUntilCast,
  p65dExtractBrainChoose,
  p65dRetracedImage,
  p65dSenTriplets,
  p65dZevlorResolve,
  p65eAbeyance,
  p65fCheckSpellManaCost,
  p65fPaySpellManaCost,
  textChange,
]
