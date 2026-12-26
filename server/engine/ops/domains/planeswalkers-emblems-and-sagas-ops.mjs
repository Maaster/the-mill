// Comprehensive Rules domain effect operations: planeswalkers-sagas-classes.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature, isSeatCommanderCard } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { copyStackObjectForRules } from '../../../rules-stack/rules-stack-copies.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { phaseOutPermanent } from '../../../rules-state/rules-phasing.mjs'
import { createTokensForRules } from '../../../rules-state/rules-tokens.mjs'
import { shuffleCards } from '../../../table/library-actions.mjs'
import { activatedAbility } from '../../ability-builders.mjs'
import { createDelayedTrigger, createReflexiveTrigger } from '../../delayed.mjs'
import { getFallenDamagedRecord } from '../../domains/choices-and-players.mjs'
import { setChaosDragonCantAttackSeats } from '../../domains/combat-statics.mjs'
import { getOpponentToYourLeft } from '../../domains/layers-and-text.mjs'
import { SPACE_SECTORS } from '../../domains/tokens-and-counters.mjs'
import { hasSeatCastCardNameThisTurn, incrementAbilityResolutionCountThisTurn } from '../../domains/turn-event-tracking.mjs'
import { OBJECT_FILTER } from '../../filters.mjs'
import { lowerGrantedManaInstructions } from '../../mana-ability-helpers.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import {
  BINDING_NAME,
  OBJECT_SET,
  PLAYER_REF,
  PLAYER_SET,
  resolveObjects,
  resolvePlayer,
  resolvePlayers,
} from '../../refs.mjs'
import { runResumableDamageBatch } from '../../resumable-events.mjs'
import { arrayOf, integer, json, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  cardManaValue,
  defineAdaptedOp,
  getEntryOrSourceCard,
  getSourceExits,
  getSourceLki,
  isLandCard,
  normalizeP64fAnswer,
  readBoundCardIds,
  seatsInTurnOrder,
  slotCardId,
  slotCardIds,
  slotSeatId,
  slotSeatIds,
  slotStackId,
  slotVal,
} from './op-context-helpers.mjs'
import { lookupCardAcrossZones } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

const EMBLEM_DURATIONS = {
  untilEndOfTurn: 'endOfTurn',
  untilYourNextTurn: 'untilControllerNextTurn',
  untilEndOfYourNextTurn: 'endOfControllerNextTurn',
  untilEndOfTargetNextTurn: 'endOfSeatTurn',
  forTheGame: 'game',
}

// ---------------------------------------------------------------------------
// 31. The Sea Devils Chapter III: until end of turn, whenever a Salamander
//     deals combat damage to a player, it deals that much damage to target
//     creature that player controls.
// ---------------------------------------------------------------------------
export const addSeaDevilsDelayedTrigger = defineOp({
  op: 'addSeaDevilsDelayedTrigger',
  fields: {},
  execute(ctx) {
    createDelayedTrigger(ctx, {
      label: 'Whenever a Salamander deals combat damage to a player this turn, it deals that much damage to target creature that player controls.',
      when: { events: ['damage-dealt'], combat: true, toPlayer: true, source: { subtype: 'Salamander' } },
      repeat: 'thisTurn',
      expires: 'endOfTurn',
      eventBindings: { damagedPlayer: 'eventTargetPlayer', damageAmount: 'eventDamageValue', damagingSalamander: 'eventSourceCard' },
      targetKind: 'creature',
      targets: [{ cardId: 'targetCard', requireCreature: true, where: { controller: { binding: 'damagedPlayer' } } }],
      program: [{ op: 'dealDamage', amount: { boundNumber: 'damageAmount' }, sourceCardId: { binding: 'damagingSalamander' }, targetCardId: { slot: 'targetCardId' } }],
    })
    return undefined
  },
  describe: () => 'register The Sea Devils Chapter III delayed combat-damage trigger until end of turn',
})

// ---------------------------------------------------------------------------
// 16. Dark Intimations: add +1 entry loyalty counter to a Bolas planeswalker spell on stack
// ---------------------------------------------------------------------------
export const addStackSpellEntryLoyalty = defineOp({
  op: 'addStackSpellEntryLoyalty',
  fields: {
    amount: QUANTITY,
    spellBinding: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const amount = evaluateQuantity(ctx, step.amount)
    if (!Number.isSafeInteger(amount) || amount <= 0) return undefined
    const raw = step.spellBinding ? ctx.bindings?.[step.spellBinding] : null
    const entry = Array.isArray(raw) ? raw[0] : raw
    const targetId = entry?.stackObjectId ?? entry?.cardId ?? ctx.stackObject?.eventStackObjectId
    const stack = ctx.turnState?.stack ?? []
    const item = stack.find((s) => s.kind === 'spell' && (s.id === targetId || s.sourceCardId === targetId || s.cardSnapshot?.id === targetId))
      ?? [...stack].reverse().find((s) => s.kind === 'spell' && /\bPlaneswalker\b/i.test(s.cardSnapshot?.type_line ?? '') && /\bBolas\b/i.test(s.cardSnapshot?.type_line ?? ''))
    if (item) {
      item.additionalEntryLoyaltyCounters = (Number.isSafeInteger(item.additionalEntryLoyaltyCounters) ? item.additionalEntryLoyaltyCounters : 0) + amount
    }
    return undefined
  },
  describe: () => 'add additional entry loyalty counters to a planeswalker spell on the stack',
})

// ---------------------------------------------------------------------------
// 5. Space Beleren: assignSpaceSectors & setSameSectorBlocking (CR 702.158)
// ---------------------------------------------------------------------------
export const assignSpaceSectors = defineOp({
  op: 'assignSpaceSectors',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    if (resume.answer && resume.state?.cardId) {
      const found = findBattlefieldCard(ctx.seats, resume.state.cardId)
      const sector = resume.answer.value
      if (found && SPACE_SECTORS.includes(sector)) {
        found.card.spaceSector = sector
        ctx.events.push({ type: 'sector-assigned', cardId: found.card.id, seatId: found.seat.id, sector })
      }
    }
    const controllerSeatId = ctx.stackObject.controllerSeatId
    // CR 702.158c: opponents assign sectors to their unassigned creatures first, then controller.
    const orderedSeats = [
      ...ctx.seats.filter((s) => !s.isEliminated && s.id !== controllerSeatId),
      ...ctx.seats.filter((s) => !s.isEliminated && s.id === controllerSeatId),
    ]
    for (const seat of orderedSeats) {
      for (const card of seat.battlefieldCards ?? []) {
        if (card.spaceSector && SPACE_SECTORS.includes(card.spaceSector)) continue
        const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(card, chars)) continue
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: `Choose a sector (alpha, beta, or gamma) for ${card.name}.`,
            options: SPACE_SECTORS.map((sector) => ({ value: sector, label: sector })),
          },
          state: { cardId: card.id },
        }
      }
    }
    return undefined
  },
  describe: () => 'assign creatures without a sector to alpha, beta, or gamma sector',
})

export const grantEmblemRule = defineOp({
  op: 'grantEmblemRule',
  fields: {
    players: PLAYER_SET,
    rule: literal(
      'freeCastFromHand',
      'graveyardCast',
      'playLandsFromGraveyard',
      'retraceInstantsSorceries',
      'uncounterableSpells',
      'untapPermanentLimit',
      'attackOnlyNearestDirection',
      'cantAttackPlaneswalkerSubtype',
      'lifeAttackTax',
      'creaturesMustAttackPermanentNextTurn',
    ),
    duration: optional(literal(...Object.keys(EMBLEM_DURATIONS))),
    where: optional(OBJECT_FILTER),
    exileInstead: optional(literal(true)),
    amount: optional(QUANTITY),
    directionFrom: optional(BINDING_NAME),
    subtype: optional(string({ maxLength: 40 })),
    planeswalkers: optional(literal(true)),
    targetPermanent: optional(OBJECT_SET),
  },
  execute(ctx, step) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const expires = step.duration ? EMBLEM_DURATIONS[step.duration] : 'endOfTurn'
    const amount = step.amount !== undefined ? Math.max(0, Math.min(100, evaluateQuantity(ctx, step.amount))) : undefined
    const rawDir = step.directionFrom !== undefined ? ctx.bindings?.[step.directionFrom] : undefined
    const direction = typeof rawDir === 'string' ? rawDir
      : typeof (Array.isArray(rawDir) ? rawDir[0] : rawDir)?.value === 'string'
        ? (Array.isArray(rawDir) ? rawDir[0] : rawDir).value
        : undefined
    const targetCard = step.targetPermanent ? resolveObjects(ctx, step.targetPermanent)[0]?.card : undefined
    const subtype = step.rule === 'attackOnlyNearestDirection'
      ? (direction ? direction.toLocaleLowerCase('en') : undefined)
      : step.subtype
    if (step.rule === 'attackOnlyNearestDirection' && subtype !== 'left' && subtype !== 'right') return undefined
    if (step.rule === 'creaturesMustAttackPermanentNextTurn' && !targetCard) return undefined
    for (const seat of resolvePlayers(ctx, step.players)) {
      addPlayerEffect(ctx.turnState, {
        kind: step.rule,
        seatId: seat.id,
        expires,
        createdTurnNumber: ctx.turnState.turnNumber,
        controllerSeatId,
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
        ...(step.where !== undefined ? { spells: structuredClone(step.where) } : {}),
        ...(step.exileInstead === true ? { linkedToSource: true } : {}),
        ...(amount !== undefined ? { amount } : {}),
        ...(subtype !== undefined ? { subtype } : {}),
        ...(step.planeswalkers === true ? { planeswalkers: true } : {}),
        ...(targetCard ? { sourceCardId: targetCard.id, sourceExits: targetCard.battlefieldExits ?? 0 } : {}),
      })
    }
    return undefined
  },
  describe: (step) => `grant emblem rule ${step.rule}`,
})

// ---------------------------------------------------------------------------
// 5. Grant an Emblem with Activated Abilities (Karn, Living Legacy; Ob Nixilis)
// ---------------------------------------------------------------------------
export const grantEmblemWithActivated = defineOp({
  op: 'grantEmblemWithActivated',
  fields: {
    name: string({ maxLength: 120 }),
    text: string({ maxLength: 500 }),
    for: optional(PLAYER_REF),
    abilities: arrayOf(json({ maxLength: 10000 }), { min: 1, max: 4 }),
  },
  execute(ctx, step) {
    const player = step.for === undefined
      ? ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
      : resolvePlayer(ctx, step.for)
    if (!player) return undefined
    const compiled = step.abilities
      .filter((a) => a?.kind === 'activated')
      .map((a) => lowerGrantedManaInstructions(activatedAbility(a)))
    player.emblems ??= []
    const emblem = {
      id: randomUUID(),
      name: step.name,
      text: step.text,
      ownerSeatId: player.id,
      colors: [],
      activatedAbilities: compiled,
    }
    player.emblems.push(emblem)
    ctx.events.push({
      type: 'emblem-created',
      seatId: player.id,
      emblemId: emblem.id,
      name: emblem.name,
    })
    return undefined
  },
  describe: () => 'create an emblem with activated abilities',
})

export const grantSourceExtraLoyalty = defineOp({
  op: 'grantSourceExtraLoyalty',
  fields: {
    amount: integer({ min: 1, max: 10 }),
  },
  execute(ctx, step) {
    const found = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!found) return undefined
    const card = found.card
    if (card.loyaltyAbilityExtraActivationTurnNumber !== ctx.turnState.turnNumber) {
      card.loyaltyAbilityExtraActivationTurnNumber = ctx.turnState.turnNumber
      card.loyaltyAbilityExtraActivationsThisTurn = 0
    }
    card.loyaltyAbilityExtraActivationsThisTurn = (Number.isSafeInteger(card.loyaltyAbilityExtraActivationsThisTurn)
      ? card.loyaltyAbilityExtraActivationsThisTurn : 0) + step.amount
    return undefined
  },
  describe: (step) => `grant ${step.amount} extra loyalty activations on source`,
})

// ---------------------------------------------------------------------------
// 14. Commander Liara Portyr (#39): Count defending players being attacked, reduce exile spell cost by X, exile top X for cast EOT.
// ---------------------------------------------------------------------------
const p64aCommanderLiaraAttack = defineOp({
  op: 'p64aCommanderLiaraAttack',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const attackedPlayers = new Set()
    for (const att of ctx.turnState.attackers ?? ctx.turnState.combat?.attackers ?? []) {
      const defenderSeatId = typeof att === 'object' ? (att.defenderSeatId ?? att.targetSeatId) : null
      const targetCardId = typeof att === 'object' ? att.targetCardId : null
      // CR 508.5: only players being attacked directly (not planeswalkers/battles).
      if (Number.isSafeInteger(defenderSeatId) && !targetCardId) attackedPlayers.add(defenderSeatId)
    }
    const x = attackedPlayers.size
    if (x <= 0) return undefined
    addPlayerEffect(ctx.turnState, {
      kind: 'exileCastCostReduction',
      seatId: controller.id,
      amount: x,
      expires: 'endOfTurn',
      sourceCardId: ctx.stackObject.sourceCardId,
    })
    const count = Math.min(x, (controller.mainDeck ?? []).length)
    for (let i = 0; i < count; i += 1) {
      const card = controller.mainDeck.pop()
      if (!card) break
      controller.libraryCount = controller.mainDeck.length
      const ownerSeat = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? controller.id)) ?? controller
      ownerSeat.exileCards ??= []
      ownerSeat.exileCards.push(card)
      ownerSeat.exileCount = ownerSeat.exileCards.length
      card.landImpulsePermission = {
        controllerSeatId: controller.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        kind: 'castNonland',
        duration: 'endOfCurrentTurn',
        allowNormalMana: true,
        grantedAtTurnNumber: ctx.turnState.turnNumber ?? 1,
      }
      ctx.events.push({ type: 'card-exiled', seatId: ownerSeat.id, cardId: card.id, cardName: card.name, from: 'library' })
    }
    return undefined
  },
})

const p64aCommandersDealPowerDamage = defineOp({
  op: 'p64aCommandersDealPowerDamage',
  fields: {
    targetFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const targetId = readBoundCardIds(ctx, step.targetFrom)[0]
    const target = typeof targetId === 'string' ? findBattlefieldCard(ctx.seats, targetId) : null
    if (!controller || !target) return undefined
    const steps = []
    for (const perm of controller.battlefieldCards ?? []) {
      if (!isSeatCommanderCard(controller, perm)) continue
      const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!isCreature(perm, chars)) continue
      const power = Number.isFinite(chars?.power) ? chars.power : (Number(perm.power) || 0)
      if (power <= 0) continue
      steps.push({
        op: 'dealDamage',
        sourceCardId: perm.id,
        sourceControllerSeatId: controller.id,
        sourceCardSnapshot: perm,
        targetCardId: target.card.id,
        amount: power,
      })
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
})

// ---------------------------------------------------------------------------
// 15. Medomai's Prophecy (#42): Chapter III delayed trigger + Chapter IV look at top of each library.
// ---------------------------------------------------------------------------
const p64aMedomaiChapterThree = defineOp({
  op: 'p64aMedomaiChapterThree',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const chosenName = live?.card?.chosenCardName ?? ctx.stackObject.cardSnapshot?.chosenCardName
    if (!controller || typeof chosenName !== 'string' || !chosenName.trim()) return undefined
    // If you already cast a spell with the chosen name earlier this turn, the next one won't be the first this turn.
    if (hasSeatCastCardNameThisTurn(ctx.turnState, controller.id, chosenName)) return undefined
    createDelayedTrigger(ctx, {
      label: `Medomai's Prophecy: When you cast ${chosenName} for the first time this turn, draw two cards.`,
      duration: 'untilEndOfTurn',
      when: {
        events: ['spell-cast'],
        seat: 'you',
        where: { name: chosenName },
      },
      program: [{ op: 'draw', players: 'you', amount: 2 }],
    })
    return undefined
  },
})

const p64aRoseRoomTreasurer = defineOp({
  op: 'p64aRoseRoomTreasurer',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume?.state) {
      const val = resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? 'decline'
      if (val === 'decline') return undefined
      const xVal = Number.parseInt(val, 10)
      if (!Number.isSafeInteger(xVal) || xVal < 0) return undefined
      if (xVal > 0) {
        const payment = getManaPayment(controller, { generic: xVal }, {})
        if (!payment) return undefined
        spendManaPayment(controller, payment)
      }
      createReflexiveTrigger(ctx, {
        label: `Rose Room Treasurer deals ${xVal} damage to any target.`,
        targetKind: 'anyDamageTarget',
        targets: [{ cardId: 'targetCard', seatId: 'targetSeat', requirePermanent: true, requireAnyDamageTarget: true }],
        targetCardId: 'targetCard',
        targetSeatId: 'targetSeat',
        program: [{ op: 'dealDamage', amount: xVal, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }],
      })
      return undefined
    }
    const srcId = ctx.stackObject.sourceCardId
    const exits = getSourceExits(ctx)
    const count = incrementAbilityResolutionCountThisTurn(ctx.turnState, srcId, exits, 'alliance')
    if (count <= 2) {
      createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        tokenName: 'Treasure',
        targetSeatId: controller.id,
      }, ctx.events, () => ({ baseCount: 1, count: 1 }))
      return undefined
    }
    const pool = controller.manaCounters ?? {}
    const totalMana = ['white', 'blue', 'black', 'red', 'green', 'colorless']
      .reduce((sum, c) => sum + (Number.isSafeInteger(pool[c]) ? Math.max(0, pool[c]) : 0), 0)
    const maxPay = Math.min(20, totalMana)
    const options = [{ value: 'decline', label: 'Decline to pay {X}' }]
    for (let x = 0; x <= maxPay; x += 1) {
      options.push({ value: String(x), label: `Pay {${x}} (deal ${x} damage to any target)` })
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Rose Room Treasurer: You may pay {X}. When you do, it deals X damage to any target.',
        options,
      },
      state: {},
    }
  },
})

// ---------------------------------------------------------------------------
// 23. Chaos Dragon (#63): Each player rolls a d20. If one or more opponents
//     had the highest result, this creature can't attack them or their PWs this combat.
// ---------------------------------------------------------------------------
const p64dChaosDragonRoll = defineOp({
  op: 'p64dChaosDragonRoll',
  fields: {},
  execute(ctx) {
    const src = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!src) return undefined
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const rolls = []
    for (const seat of seatsInTurnOrder(ctx, controllerSeatId, { liveOnly: true })) {
      const value = randomInt(1, 21)
      rolls.push({ seatId: seat.id, value })
      ctx.events.push({
        type: 'dice-rolled',
        seatId: seat.id,
        sides: 20,
        dieSides: 20,
        results: [value],
        result: value,
        sourceCardId: src.card.id,
      })
    }
    const maxVal = Math.max(0, ...rolls.map((r) => r.value))
    const forbiddenOpponents = rolls
      .filter((r) => r.seatId !== controllerSeatId && r.value === maxVal)
      .map((r) => r.seatId)
    if (forbiddenOpponents.length > 0) {
      setChaosDragonCantAttackSeats(ctx.turnState, src.card.id, src.card.battlefieldExits ?? 0, forbiddenOpponents)
    }
    return undefined
  },
  describe: () => 'each player rolls a d20; Chaos Dragon cant attack highest-rolling opponents or their planeswalkers this combat',
})

// ---------------------------------------------------------------------------
// 35. Bane's Contingency (#68): Counter target spell; if it targets a commander
//     you control, also scry 2 then draw a card.
// ---------------------------------------------------------------------------
const p64eBanesContingency = defineOp({
  op: 'p64eBanesContingency',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const targetStackId = slotStackId(ctx)
    const stackIdx = (ctx.turnState.stack ?? []).findIndex((o) => o.id === targetStackId)
    if (!controller || stackIdx < 0) return undefined
    const targetSpell = ctx.turnState.stack[stackIdx]
    const targetedIds = [
      ...(typeof targetSpell.targetCardId === 'string' ? [targetSpell.targetCardId] : []),
      ...(typeof targetSpell.secondaryTargetCardId === 'string' ? [targetSpell.secondaryTargetCardId] : []),
      ...(Array.isArray(targetSpell.targetCardIds) ? targetSpell.targetCardIds : []),
      ...(targetSpell.instructions ?? []).flatMap((inst) => [
        ...(typeof inst?.targetCardId === 'string' ? [inst.targetCardId] : []),
        ...(typeof inst?.secondTargetCardId === 'string' ? [inst.secondTargetCardId] : []),
        ...(Array.isArray(inst?.targetCardIds) ? inst.targetCardIds : []),
      ]),
    ]
    const targetsMyCommander = targetedIds.some((id) => {
      const perm = (controller.battlefieldCards ?? []).find((p) => p.id === id)
      return perm && isSeatCommanderCard(controller, perm)
    })
    // Counter target spell
    ctx.turnState.stack.splice(stackIdx, 1)
    if (targetSpell.isCopy !== true && targetSpell.cardSnapshot) {
      const owner = ctx.seats.find((s) => s.id === (targetSpell.cardSnapshot.ownerSeatId ?? targetSpell.controllerSeatId))
      if (owner) putCardIntoGraveyard(owner, targetSpell.cardSnapshot, { from: 'stack', seats: ctx.seats, turnState: ctx.turnState })
    }
    ctx.events.push({ type: 'spell-countered', cardId: targetSpell.sourceCardId, seatId: targetSpell.controllerSeatId })
    ctx.bindings.targetedMyCommander = { value: targetsMyCommander ? 1 : 0 }
    return undefined
  },
  describe: () => "Bane's Contingency counter and check if spell targeted your commander",
})

// ---------------------------------------------------------------------------
// 23. Kaboom! (#47): For each target player or planeswalker, reveal cards from
//     top of your library until nonland, deal damage = MV, put revealed on bottom.
// ---------------------------------------------------------------------------
const p64eKaboom = defineOp({
  op: 'p64eKaboom',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    let entries
    let entryIndex = 0
    if (resume.state?.__replDamage) {
      entries = resume.state.entries ?? []
      entryIndex = resume.state.entryIndex ?? 0
      const revealedCount = resume.state.revealedCount ?? 0
      const res = runResumableDamageBatch(ctx, [], resume, {
        outerState: { entries, entryIndex, revealedCount },
      })
      if (res.decision) return res
      if (revealedCount > 0 && (controller.mainDeck ?? []).length > 0) {
        const take = Math.min(revealedCount, controller.mainDeck.length)
        const revealed = []
        for (let i = 0; i < take; i += 1) revealed.push(controller.mainDeck.pop())
        controller.mainDeck.unshift(...revealed)
        controller.deckCount = controller.mainDeck.length
      }
      entryIndex += 1
    } else {
      const targetSeats = slotSeatIds(ctx)
      const targetCards = slotCardIds(ctx)
      entries = [
        ...targetSeats.map((seatId) => ({ kind: 'seat', seatId })),
        ...targetCards.map((cardId) => ({ kind: 'card', cardId })),
      ]
    }
    for (; entryIndex < entries.length; entryIndex += 1) {
      const entry = entries[entryIndex]
      const deck = controller.mainDeck ?? []
      let revealedCount = 0
      let hit = null
      while (revealedCount < deck.length) {
        const card = deck[deck.length - 1 - revealedCount]
        revealedCount += 1
        if (!isLandCard(card)) {
          hit = card
          break
        }
      }
      if (hit) {
        const dmg = cardManaValue(hit)
        if (dmg > 0) {
          const item = entry.kind === 'seat'
            ? { targetSeatId: entry.seatId, amount: dmg }
            : { targetCardId: entry.cardId, amount: dmg }
          const res = runResumableDamageBatch(ctx, [item], {}, { outerState: { entries, entryIndex, revealedCount } })
          if (res.decision) return res
        }
      }
      if (revealedCount > 0 && deck.length > 0) {
        const take = Math.min(revealedCount, deck.length)
        const revealed = []
        for (let i = 0; i < take; i += 1) revealed.push(deck.pop())
        deck.unshift(...revealed)
        controller.deckCount = deck.length
      }
    }
    return undefined
  },
  describe: () => 'Kaboom! reveal until nonland per target player/planeswalker and deal MV damage',
})

// ---------------------------------------------------------------------------
// 24. The Phasing of Zhalfir (#48): Another target nonland permanent phases
//     out and can't phase in for as long as you control this Saga.
// ---------------------------------------------------------------------------
const p64ePhasingOfZhalfirChapter = defineOp({
  op: 'p64ePhasingOfZhalfirChapter',
  fields: {},
  execute(ctx) {
    const targetId = slotCardId(ctx)
    const src = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (typeof targetId !== 'string' || !src) return undefined
    const target = findBattlefieldCard(ctx.seats, targetId)
    if (!target) return undefined
    const events = phaseOutPermanent(ctx.seats, targetId)
    ctx.events.push(...events)
    // Attach controller-locked source tracking to the newly created phased-out group
    const group = (target.seat.phasedOutPermanentGroups ?? []).findLast((g) => g.id === targetId)
    if (group && src.seat.id === ctx.stackObject.controllerSeatId) {
      group.phaseInLockedSourceCardId = src.card.id
      group.phaseInLockedControllerSeatId = ctx.stackObject.controllerSeatId
      group.phaseInLockedSourceExits = src.card.battlefieldExits ?? 0
    }
    return undefined
  },
  describe: () => "phase out target nonland permanent; can't phase in while you control source",
})

// ---------------------------------------------------------------------------
// 33. Temporal Firestorm (#19): phase out up to X (times kicked) creatures/planeswalkers you control
// ---------------------------------------------------------------------------
const p64fTemporalFirestormPhaseOut = defineAdaptedOp({
  op: 'p64fTemporalFirestormPhaseOut',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const paid = Array.isArray(ctx.stackObject.paidOptionalCosts) ? ctx.stackObject.paidOptionalCosts : []
    const timesKicked = (paid.includes('kickerA') ? 1 : 0) + (paid.includes('kickerB') ? 1 : 0)
    if (timesKicked <= 0) return undefined

    const eligible = (controller.battlefieldCards ?? []).filter((c) => {
      if (c.isPhasedOut === true) return false
      const chars = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return /\b(?:Creature|Planeswalker)\b/i.test(String(chars.typeLine ?? c.type_line ?? '').split(/\s+[—-]/, 1)[0])
    })
    if (eligible.length === 0) return undefined

    if (resume.stage !== 'chosen') {
      return {
        suspend: {
          stage: 'chosen',
          decision: {
            kind: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: `Temporal Firestorm: choose up to ${timesKicked} creature(s) and/or planeswalker(s) you control to phase out.`,
            min: 0,
            max: Math.min(timesKicked, eligible.length),
            cardIds: eligible.map((c) => c.id),
          },
        },
      }
    }

    const pickedIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds.slice(0, timesKicked) : []
    for (const cid of pickedIds) {
      const found = findBattlefieldCard(ctx.seats, cid)
      if (!found || found.seat.id !== controller.id || found.card.isPhasedOut === true) continue
      found.card.isPhasedOut = true
      found.card.phasedOutBySeatId = controller.id
      ctx.events.push({ type: 'permanent-phased-out', cardId: found.card.id, seatId: controller.id })
    }
    return undefined
  },
  describe: () => 'choose up to X (times kicked) creatures/planeswalkers you control and phase them out',
})

// ============================================================================
// 6. p65cBarroomBrawl — Barroom Brawl: target creature you control fights
//    target creature opponent to your left controls; then that player may copy
// ============================================================================
const p65cBarroomBrawl = defineOp({
  op: 'p65cBarroomBrawl',
  decides: true,
  fields: {
    yourCreatureId: string({ maxLength: 64 }),
    oppCreatureId: string({ maxLength: 64 }),
  },
  execute(ctx, step, resume = {}) {
    const leftOpp = getOpponentToYourLeft(ctx.seats, ctx.stackObject.controllerSeatId)
    if (!resume.state) {
      const yours = findBattlefieldCard(ctx.seats, step.yourCreatureId)
      const theirs = findBattlefieldCard(ctx.seats, step.oppCreatureId)
      if (yours && theirs) {
        const charsA = deriveCardCharacteristics(yours.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const charsB = deriveCardCharacteristics(theirs.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (isCreature(yours.card, charsA) && isCreature(theirs.card, charsB)) {
          const pA = Math.max(0, Number(charsA.power) || 0)
          const pB = Math.max(0, Number(charsB.power) || 0)
          if (pA > 0) {
            theirs.card.damageMarked = (Number(theirs.card.damageMarked) || 0) + pA
            ctx.events.push({ type: 'damage-dealt', sourceCardId: yours.card.id, sourceControllerSeatId: yours.seat.id,
              targetCardId: theirs.card.id, amount: pA, combat: false })
          }
          if (pB > 0) {
            yours.card.damageMarked = (Number(yours.card.damageMarked) || 0) + pB
            ctx.events.push({ type: 'damage-dealt', sourceCardId: theirs.card.id, sourceControllerSeatId: theirs.seat.id,
              targetCardId: yours.card.id, amount: pB, combat: false })
          }
        }
      }
      if (!leftOpp) return undefined
      return {
        decision: {
          type: 'yesNo',
          chooserSeatId: leftOpp.id,
          prompt: 'Copy Barroom Brawl and choose new targets for the copy?',
          yesLabel: 'Copy',
          noLabel: 'Decline',
        },
        state: { leftOppSeatId: leftOpp.id },
      }
    }
    if (resume.answer?.value !== 'yes') return undefined
    const copier = ctx.seats.find((s) => s.id === resume.state.leftOppSeatId && !s.isEliminated)
    if (!copier) return undefined
    const selfSource = {
      ...structuredClone(ctx.stackObject),
      instructions: (ctx.stackObject.instructions ?? []).map(({ effectContinuation: _ec, ...inst }) => structuredClone(inst)),
    }
    copyStackObjectForRules(ctx.seats, ctx.turnState, { ...ctx.stackObject, controllerSeatId: copier.id }, {
      sourceStackObjectSnapshot: selfSource,
      mayChooseNewTargets: true,
    }, ctx.events)
    return undefined
  },
  describe: () => 'fight creature of opponent to your left, who may copy this spell',
})

// ---------------------------------------------------------------------------
// 34. Deification (#52): choose planeswalker type as it enters
// ---------------------------------------------------------------------------
const p65dDeificationEntry = defineOp({
  op: 'p65dDeificationEntry',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const entryCard = getEntryOrSourceCard(ctx)
    if (!entryCard) return undefined
    if (resume.state) {
      const val = String(resume.answer?.value ?? '').trim()
      if (val) entryCard.chosenPlaneswalkerType = val
      return undefined
    }
    return {
      decision: {
        type: 'chooseName',
        chooserSeatId: ctx.stackObject.controllerSeatId,
        nameKind: 'planeswalkerType',
        excludeLandNames: false,
        suggestions: [],
        prompt: 'Choose a planeswalker type for Deification.',
      },
      state: { phase: 'pwType' },
    }
  },
  describe: () => 'choose a planeswalker type as Deification enters',
})

// ---------------------------------------------------------------------------
// 22. The Fallen (#33): deal 1 damage to each opponent and planeswalker it dealt damage to this game
// ---------------------------------------------------------------------------
const p65dTheFallenUpkeep = defineOp({
  op: 'p65dTheFallenUpkeep',
  fields: {},
  execute(ctx) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    const lki = getSourceLki(ctx)
    const src = live ?? lki?.card
    const record = getFallenDamagedRecord(ctx.turnState, src)
    if (!record || record.exits !== (src?.battlefieldExits ?? 0)) return undefined
    const steps = []
    for (const sid of record.seatIds ?? []) {
      if (sid === controllerSeatId) continue
      const opp = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
      if (!opp) continue
      steps.push({ op: 'dealDamage', targetSeatId: opp.id, amount: 1 })
    }
    for (const pw of record.planeswalkers ?? []) {
      const found = findBattlefieldCard(ctx.seats, pw.cardId)
      if (!found || (found.card.battlefieldExits ?? 0) !== pw.exits) continue
      const ch = deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!/\bPlaneswalker\b/i.test(String(ch?.typeLine ?? found.card.type_line ?? ''))) continue
      steps.push({ op: 'dealDamage', targetCardId: found.card.id, amount: 1 })
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'deal 1 damage to each opponent and planeswalker this creature has dealt damage to this game',
})

export const PLANESWALKERS_EMBLEMS_AND_SAGAS_OPS = [
  addSeaDevilsDelayedTrigger,
  addStackSpellEntryLoyalty,
  assignSpaceSectors,
  grantEmblemRule,
  grantEmblemWithActivated,
  grantSourceExtraLoyalty,
  p64aCommanderLiaraAttack,
  p64aCommandersDealPowerDamage,
  p64aMedomaiChapterThree,
  p64aRoseRoomTreasurer,
  p64dChaosDragonRoll,
  p64eBanesContingency,
  p64eKaboom,
  p64ePhasingOfZhalfirChapter,
  p64fTemporalFirestormPhaseOut,
  p65cBarroomBrawl,
  p65dDeificationEntry,
  p65dTheFallenUpkeep,
]
