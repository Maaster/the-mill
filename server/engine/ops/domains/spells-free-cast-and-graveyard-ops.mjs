// Comprehensive Rules domain effect operations: spells-casting.

import { getCardSpellDefinition } from '../../../card-rules.mjs'
import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { millForRules } from '../../../rules-state/rules-mill.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { createDelayedTrigger, createReflexiveTrigger } from '../../delayed.mjs'
import { grantNextSpellOfTypeFreeThisTurn } from '../../domains/combat-statics.mjs'
import { sharesCardType } from '../../domains/zone-and-target-rules.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { arrayOf, json, literal, optional, string } from '../../schema.mjs'
import { copyStackObject } from '../copies.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  cardManaValue,
  defineAdaptedOp,
  isLandCard,
  liveSeatsInTurnOrder,
  normalizeP64fAnswer,
  slotCardId,
  slotSeatId,
  slotSeatIds,
  slotStackId,
  slotVal,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { createCustomTokens, findCardInZone, lookupCardAcrossZones, removeFromGraveyard } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// ---------------------------------------------------------------------------
// 43. Baral and Kari Zev (#24): May cast spell with lesser MV sharing a card
//     type with triggering spell from hand free; if don't, create First Mate Ragavan (haste EOT).
// ---------------------------------------------------------------------------
export const FIRST_MATE_RAGAVAN = {
  name: 'First Mate Ragavan',
  typeLine: 'Token Legendary Creature — Monkey Pirate',
  power: 2,
  toughness: 1,
  colors: ['R'],
  keywords: [],
}

// ---------------------------------------------------------------------------
// 32. Havengul Lich: grant graveyard cast permission for target creature card
//     this turn AND delayed trigger granting Havengul Lich its activated
//     abilities until end of turn when cast.
// ---------------------------------------------------------------------------
export const addHavengulLichPermission = defineOp({
  op: 'addHavengulLichPermission',
  fields: {
    card: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller || typeof step.card !== 'string') return undefined
    let targetCard = null
    for (const s of ctx.seats) {
      const found = (s.graveyardCards ?? []).find((c) => c.id === step.card)
      if (found) { targetCard = found; break }
    }
    if (!targetCard) return undefined
    ctx.turnState.graveyardCastPermissions ??= []
    ctx.turnState.graveyardCastPermissions.push({
      id: randomUUID(),
      seatId: controller.id,
      cardId: targetCard.id,
      expiresAtTurnNumber: ctx.turnState.turnNumber,
      sourceCardId: ctx.stackObject.sourceCardId,
    })
    targetCard.graveyardCastPermission = {
      controllerSeatId: controller.id,
      sourceCardId: ctx.stackObject.sourceCardId ?? '',
      grantedAtTurnNumber: ctx.turnState.turnNumber,
    }
    createDelayedTrigger(ctx, {
      label: 'When you cast that card this turn, Havengul Lich gains all activated abilities of that card until end of turn.',
      when: { events: ['spell-cast'], card: { cardId: targetCard.id }, seat: 'you' },
      expires: 'endOfTurn',
      program: [{ op: 'grantInheritedActivatedUntilEot', objects: { source: true }, fromCardId: targetCard.id }],
    })
    return undefined
  },
  describe: () => 'allow casting target graveyard creature card this turn and inherit its activated abilities when cast',
})

// ============================================================================
// 2. Exchange control of source permanent and target spell (#47 Perplexing Chimera)
// ============================================================================
export const exchangeControlWithSpell = defineOp({
  op: 'exchangeControlWithSpell',
  fields: {
    stackObject: string({ maxLength: 64 }),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    if (step.bind) ctx.bindings[step.bind] = { value: 0 }
    const spellObj = (ctx.turnState.stack ?? []).find((item) => item.id === step.stackObject && item.kind === 'spell')
    const found = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!spellObj || !found) return undefined
    const spellCtrlId = spellObj.controllerSeatId
    const permCtrlId = found.seat.id
    // CR 701.10a: exchange does nothing if controllers are the same or either object is missing
    if (spellCtrlId === permCtrlId) return undefined
    const spellCtrlSeat = ctx.seats.find((s) => s.id === spellCtrlId && !s.isEliminated)
    if (!spellCtrlSeat) return undefined
    // Move permanent from permCtrlSeat to spellCtrlSeat
    const idx = found.seat.battlefieldCards.findIndex((c) => c.id === found.card.id)
    if (idx < 0) return undefined
    const [moved] = found.seat.battlefieldCards.splice(idx, 1)
    found.seat.battlefieldCount = found.seat.battlefieldCards.length
    spellCtrlSeat.battlefieldCards.push(moved)
    spellCtrlSeat.battlefieldCount = spellCtrlSeat.battlefieldCards.length
    // Change spell controller to permCtrlId
    spellObj.controllerSeatId = permCtrlId
    ctx.events.push({
      type: 'control-changed',
      cardId: moved.id,
      previousSeatId: permCtrlId,
      seatId: spellCtrlId,
    })
    ctx.events.push({
      type: 'spell-control-changed',
      stackObjectId: spellObj.id,
      cardId: spellObj.sourceCardId,
      previousSeatId: spellCtrlId,
      seatId: permCtrlId,
    })
    if (step.bind) ctx.bindings[step.bind] = { value: 1 }
    return undefined
  },
  describe: () => 'exchange control of this permanent and target spell',
})

// Hallowed Moonlight: until end of turn, if a creature would enter and it wasn't cast, exile it instead.
export const exileNonCastCreaturesThisTurn = defineOp({
  op: 'exileNonCastCreaturesThisTurn',
  fields: {},
  execute(ctx) {
    addPlayerEffect(ctx.turnState, {
      kind: 'exileNonCastEnteringCreatures',
      seatId: ctx.stackObject.controllerSeatId,
      expires: 'endOfTurn',
      createdTurnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => 'exile non-cast entering creatures this turn',
})

// #68 Court of Locthwain: until end of turn, may cast a spell from among cards exiled with this enchantment without paying its mana cost.
export const grantCourtFreeCastThisTurn = defineOp({
  op: 'grantCourtFreeCastThisTurn',
  fields: {},
  execute(ctx) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
    addPlayerEffect(ctx.turnState, {
      kind: 'courtOfLocthwainFreeCast',
      seatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId ?? '',
      sourceExits: source?.battlefieldExits ?? 0,
      amount: 1,
      expires: 'endOfTurn',
      createdTurnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => 'grant one free cast from cards exiled with this enchantment until end of turn',
})

// ---------------------------------------------------------------------------
// 20. World War Hulk (#57): Next red or green creature spell you cast this turn is free.
// ---------------------------------------------------------------------------
const p64aNextSpellFreeThisTurn = defineOp({
  op: 'p64aNextSpellFreeThisTurn',
  fields: {
    colors: optional(arrayOf(literal('W', 'U', 'B', 'R', 'G'), { min: 1, max: 5 })),
    types: optional(arrayOf(string({ maxLength: 30 }), { min: 1, max: 5 })),
  },
  execute(ctx, step) {
    addPlayerEffect(ctx.turnState, {
      kind: 'nextSpellFreeCast',
      seatId: ctx.stackObject.controllerSeatId,
      colors: step.colors ? [...step.colors] : undefined,
      types: step.types ? [...step.types] : undefined,
      remaining: 1,
      expires: 'endOfTurn',
      sourceCardId: ctx.stackObject.sourceCardId,
    })
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 14. Apex Observatory (#37): The next spell you cast this turn of the chosen
//     card type can be cast without paying its mana cost.
// ---------------------------------------------------------------------------
const p64dApexObservatoryNextFreeCast = defineOp({
  op: 'p64dApexObservatoryNextFreeCast',
  fields: {},
  execute(ctx) {
    const src = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const chosenType = src?.card?.chosenCardType ?? ctx.stackObject?.cardSnapshot?.chosenCardType
    if (typeof chosenType === 'string' && chosenType.length > 0) {
      grantNextSpellOfTypeFreeThisTurn(ctx.turnState, ctx.stackObject.controllerSeatId, chosenType)
    }
    return undefined
  },
  describe: () => 'the next spell you cast this turn of the chosen card type can be cast without paying its mana cost',
})

const p64eBaralAndKariZev = defineOp({
  op: 'p64eBaralAndKariZev',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const createRagavan = () => {
      const beforeIds = new Set((controller.battlefieldCards ?? []).map((c) => c.id))
      createCustomTokens(ctx, controller.id, 1, FIRST_MATE_RAGAVAN)
      const created = (controller.battlefieldCards ?? []).filter((c) => !beforeIds.has(c.id))
      for (const t of created) {
        pushContinuous(ctx, {
          sourceCardId: ctx.stackObject.sourceCardId,
          controllerSeatId: controller.id,
          duration: 'endOfTurn',
          affectedCardIds: [t.id],
          affectedExits: { [t.id]: t.battlefieldExits ?? 0 },
          layer: 'ability',
          operation: { type: 'addKeywords', keywords: ['Haste'] },
        })
      }
    }
    const phase = resume?.state?.phase ?? 'chooseCard'
    if (phase === 'chooseCard') {
      const triggerMv = Number.isSafeInteger(ctx.bindings?.triggerSpellMv?.value)
        ? ctx.bindings.triggerSpellMv.value
        : Number.isSafeInteger(ctx.stackObject.triggerEventManaValue)
          ? ctx.stackObject.triggerEventManaValue
          : 0
      const triggerTypeLine = String(ctx.bindings?.triggerSpellTypeLine?.value ?? ctx.stackObject.triggerEventTypeLine ?? '')
      const eligible = (controller.handCards ?? []).filter((c) =>
        !isLandCard(c) && cardManaValue(c) < triggerMv && sharesCardType(c.type_line, triggerTypeLine))
      if (eligible.length === 0) {
        createRagavan()
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Baral and Kari Zev: you may choose a spell with lesser mana value sharing a card type to cast free (or decline for First Mate Ragavan).',
          min: 0,
          max: 1,
          options: eligible.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
        },
        state: { phase: 'castOffer' },
      }
    }
    if (phase === 'castOffer') {
      const pickedId = resume.answer?.selectedValues?.[0] ?? resume.answer?.cardIds?.[0] ?? null
      const card = (controller.handCards ?? []).find((c) => c.id === pickedId)
      if (!card) {
        createRagavan()
        return undefined
      }
      const cardDef = getCardSpellDefinition(card)
      return {
        decision: {
          type: 'castOffer',
          chooserSeatId: controller.id,
          sourceZone: 'effect',
          prompt: `Baral and Kari Zev: cast ${card.name} without paying its mana cost.`,
          options: [{
            id: card.id,
            name: String(card.name ?? 'Card').slice(0, 200),
            seatId: controller.id,
            zone: 'hand',
            free: true,
            spellCard: { ...structuredClone(card), ...(cardDef ? { rulesSpell: cardDef } : {}) },
          }],
        },
        state: { phase: 'afterCast' },
      }
    }
    if (!resume.answer?.cardId && resume.answer?.cast !== true) {
      createRagavan()
    }
    return undefined
  },
  describe: () => 'Baral and Kari Zev cast lesser-MV shared-type spell free or create First Mate Ragavan',
})

// ---------------------------------------------------------------------------
// 33. Endless Detour (#65): Owner of target spell, nonland permanent, or card
//     in a graveyard puts it on their choice of top or bottom of library.
// ---------------------------------------------------------------------------
const p64eEndlessDetour = defineOp({
  op: 'p64eEndlessDetour',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const targetId = slotCardId(ctx) ?? slotStackId(ctx)
    if (typeof targetId !== 'string') return undefined
    const locate = () => {
      const stackIdx = (ctx.turnState.stack ?? []).findIndex((o) => o.id === targetId || o.sourceCardId === targetId)
      if (stackIdx >= 0) {
        const obj = ctx.turnState.stack[stackIdx]
        const ownerSeatId = obj.cardSnapshot?.ownerSeatId ?? obj.controllerSeatId
        return { kind: 'stack', stackIdx, obj, ownerSeatId, name: obj.cardSnapshot?.name ?? obj.label ?? 'spell' }
      }
      const bf = findBattlefieldCard(ctx.seats, targetId)
      if (bf) {
        return { kind: 'battlefield', seat: bf.seat, card: bf.card, ownerSeatId: bf.card.ownerSeatId ?? bf.seat.id, name: bf.card.name }
      }
      for (const s of ctx.seats) {
        const c = (s.graveyardCards ?? []).find((x) => x.id === targetId)
        if (c) return { kind: 'graveyard', seat: s, card: c, ownerSeatId: c.ownerSeatId ?? s.id, name: c.name }
      }
      return null
    }
    const found = locate()
    if (!found) return undefined
    const owner = ctx.seats.find((s) => s.id === found.ownerSeatId && !s.isEliminated)
    if (!owner) return undefined
    if (!resume?.state) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: owner.id,
          prompt: `Endless Detour: put ${found.name} on the top or bottom of your library?`,
          options: [
            { value: 'top', label: 'Top of library' },
            { value: 'bottom', label: 'Bottom of library' },
          ],
        },
        state: { targetId },
      }
    }
    const pos = resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? 'top'
    let cardToMove = null
    if (found.kind === 'stack') {
      ctx.turnState.stack.splice(found.stackIdx, 1)
      if (found.obj.isCopy !== true && found.obj.cardSnapshot) {
        cardToMove = found.obj.cardSnapshot
      }
    } else if (found.kind === 'battlefield') {
      const idx = found.seat.battlefieldCards.findIndex((c) => c.id === found.card.id)
      if (idx >= 0) {
        found.seat.battlefieldCards.splice(idx, 1)
        found.seat.battlefieldCount = found.seat.battlefieldCards.length
        if (found.card.isToken !== true) cardToMove = found.card
      }
    } else if (found.kind === 'graveyard') {
      cardToMove = removeFromGraveyard(found.seat, found.card.id)
    }
    if (cardToMove) {
      if (pos === 'bottom') owner.mainDeck.unshift(cardToMove)
      else owner.mainDeck.push(cardToMove)
      owner.deckCount = owner.mainDeck.length
    }
    return undefined
  },
  describe: () => 'Endless Detour put target spell/nonland permanent/graveyard card on top or bottom',
})

// ---------------------------------------------------------------------------
// 5. Memory Vampire (#7): Optional collect evidence 9; when you do, reflexive
//    trigger targets a nonland card in defending player's graveyard to cast free.
// ---------------------------------------------------------------------------
const p64eMemoryVampireEvidence = defineOp({
  op: 'p64eMemoryVampireEvidence',
  decides: true,
  fields: { defendingPlayer: PLAYER_REF, millAmount: optional(QUANTITY) },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const defender = resolvePlayer(ctx, step.defendingPlayer)
    if (!controller || !defender) return undefined
    if (!resume?.state && step.millAmount !== undefined) {
      const amt = Math.max(0, evaluateQuantity(ctx, step.millAmount))
      const seatIds = slotSeatIds(ctx)
      if (amt > 0) {
        for (const sid of seatIds) {
          const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
          if (seat) millForRules(ctx.seats, seat, amt, ctx.events, { turnState: ctx.turnState })
        }
      }
    }
    const gyCards = controller.graveyardCards ?? []
    const totalMv = gyCards.reduce((sum, c) => sum + cardManaValue(c), 0)
    if (!resume?.state) {
      if (totalMv < 9) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Memory Vampire: collect evidence 9?',
          options: [
            { value: 'yes', label: 'Collect evidence 9' },
            { value: 'no', label: 'Decline' },
          ],
        },
        state: { phase: 'ask', defenderSeatId: defender.id },
      }
    }
    if (resume.state.phase === 'ask') {
      const choice = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      if (choice !== 'yes') return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Collect evidence 9: exile cards with total mana value 9 or greater from your graveyard.',
          min: 1,
          max: gyCards.length,
          options: gyCards.map((c) => ({
            id: c.id,
            name: `${c.name} (MV ${cardManaValue(c)})`.slice(0, 200),
            seatId: controller.id,
          })),
        },
        state: { phase: 'exile', defenderSeatId: resume.state.defenderSeatId },
      }
    }
    const pickedIds = resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []
    const pickedCards = pickedIds.map((id) => gyCards.find((c) => c.id === id)).filter(Boolean)
    const sumMv = pickedCards.reduce((s, c) => s + cardManaValue(c), 0)
    if (sumMv < 9) return undefined
    for (const c of pickedCards) {
      moveCardToExile(ctx.seats, { id: c.id, sourceZone: 'graveyard', sourceSeatId: controller.id, targetSeatId: controller.id })
    }
    ctx.events.push({ type: 'evidence-collected', seatId: controller.id, amount: sumMv })
    const defSeatId = resume.state.defenderSeatId
    const targets = [{
      cardId: 'targetCard',
      zone: 'graveyard',
      ...(defSeatId !== controller.id ? { requireOpponent: true } : { requireController: true }),
      where: { not: { types: ['Land'] } },
    }]
    createReflexiveTrigger(ctx, {
      label: "Memory Vampire: you may cast target nonland card from defending player's graveyard without paying its mana cost.",
      targetKind: 'graveyardCard',
      targets,
      targetCardId: 'targetCard',
      program: [{ op: 'p64eOfferFreeCastFromGraveyard', cardId: { slot: 'targetCardId' } }],
    })
    return undefined
  },
  describe: () => 'Memory Vampire optional collect evidence 9 and reflexive free cast',
})

const p64eOfferFreeCastFromGraveyard = defineOp({
  op: 'p64eOfferFreeCastFromGraveyard',
  decides: true,
  fields: { cardId: json({ maxLength: 200 }) },
  execute(ctx, step, resume = {}) {
    if (resume?.state) return undefined
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const cardId = typeof step.cardId === 'string' ? step.cardId : slotCardId(ctx)
    if (typeof cardId !== 'string') return undefined
    let foundCard = null
    let foundSeat = null
    for (const s of ctx.seats) {
      const c = (s.graveyardCards ?? []).find((x) => x.id === cardId)
      if (c) { foundCard = c; foundSeat = s; break }
    }
    if (!foundCard || isLandCard(foundCard)) return undefined
    const foundDef = getCardSpellDefinition(foundCard)
    return {
      decision: {
        type: 'castOffer',
        chooserSeatId: controller.id,
        sourceZone: 'effect',
        prompt: `You may cast ${foundCard.name} without paying its mana cost.`,
        options: [{
          id: foundCard.id,
          name: String(foundCard.name ?? 'Card').slice(0, 200),
          seatId: foundSeat?.id ?? controller.id,
          zone: 'graveyard',
          free: true,
          spellCard: { ...structuredClone(foundCard), ...(foundDef ? { rulesSpell: foundDef } : {}) },
        }],
      },
      state: { done: true },
    }
  },
  describe: () => 'offer free cast of target graveyard card',
})

// ---------------------------------------------------------------------------
// 10. Soul Sculptor (#17): Target creature becomes an enchantment and loses
//     all abilities until a player casts a creature spell.
// ---------------------------------------------------------------------------
const p64eSoulSculptor = defineOp({
  op: 'p64eSoulSculptor',
  fields: {},
  execute(ctx) {
    const live = findBattlefieldCard(ctx.seats, slotCardId(ctx))
    if (!live) return undefined
    const targetIds = [live.card.id]
    const exitsMap = { [live.card.id]: live.card.battlefieldExits ?? 0 }
    pushContinuous(ctx, {
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      duration: 'permanent',
      untilAnyPlayerCastsCreatureSpell: true,
      affectedCardIds: targetIds,
      affectedExits: exitsMap,
      layer: 'type',
      operation: { type: 'setTypeLine', typeLine: 'Enchantment' },
    })
    pushContinuous(ctx, {
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      duration: 'permanent',
      untilAnyPlayerCastsCreatureSpell: true,
      affectedCardIds: targetIds,
      affectedExits: exitsMap,
      layer: 'ability',
      operation: { type: 'removeAllAbilities' },
    })
    return undefined
  },
  describe: () => 'Soul Sculptor make target creature an enchantment losing abilities until creature spell cast',
})

// ---------------------------------------------------------------------------
// 2. Soundwave, Sonic Spy (#3): Exile target instant/sorcery with MV = damage
//    dealt from damaged player's graveyard. Copy it. May cast free; if do, convert.
// ---------------------------------------------------------------------------
const p64eSoundwaveCastAndConvert = defineOp({
  op: 'p64eSoundwaveCastAndConvert',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume?.state) {
      if (resume.answer?.cast === true) {
        const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
        if (live && live.card.card_faces?.length > 1) {
          live.card.activeFaceIndex = (live.card.activeFaceIndex ?? 0) === 0 ? 1 : 0
          ctx.events.push({ type: 'permanent-transformed', cardId: live.card.id, seatId: live.seat.id })
        }
      }
      return undefined
    }
    const targetCardId = slotCardId(ctx)
    if (typeof targetCardId !== 'string') return undefined
    let gyOwner = null
    let gyCard = null
    for (const s of ctx.seats) {
      const found = (s.graveyardCards ?? []).find((c) => c.id === targetCardId)
      if (found) { gyOwner = s; gyCard = found; break }
    }
    if (!gyOwner || !gyCard) return undefined
    const moved = moveCardToExile(ctx.seats, {
      id: gyCard.id,
      sourceZone: 'graveyard',
      sourceSeatId: gyOwner.id,
      targetSeatId: gyOwner.id,
    })
    if (!moved.ok) return undefined
    const copyCard = { ...structuredClone(gyCard), id: randomUUID(), ownerSeatId: controller.id, isToken: false }
    const copyDef = getCardSpellDefinition(copyCard)
    return {
      decision: {
        type: 'castOffer',
        chooserSeatId: controller.id,
        sourceZone: 'effect',
        prompt: `Soundwave: you may cast the copy of ${gyCard.name} without paying its mana cost.`,
        options: [{
          id: copyCard.id,
          name: String(gyCard.name ?? 'Card').slice(0, 200),
          seatId: controller.id,
          copy: true,
          free: true,
          spellCard: { ...copyCard, ...(copyDef ? { rulesSpell: copyDef } : {}) },
        }],
      },
      state: { copiedName: gyCard.name },
    }
  },
  describe: () => 'Soundwave exile, copy, cast free, and convert',
})

// ---------------------------------------------------------------------------
// 35. Aminatou's Augury (#32): exile top 8, may put a land onto battlefield, cast 1 free per card type UEOT
// ---------------------------------------------------------------------------
const p64fAminatousAugury = defineAdaptedOp({
  op: 'p64fAminatousAugury',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    let state = resume.state
    if (!state) {
      const deck = controller.mainDeck ?? []
      const count = Math.min(8, deck.length)
      const exiled = count > 0 ? deck.splice(deck.length - count, count).reverse() : []
      controller.deckCount = deck.length
      if (exiled.length === 0) return undefined
      const groupId = randomUUID()
      controller.exileCards ??= []
      for (const card of exiled) {
        card.exiledFaceDown = false
        card.landImpulsePermission = {
          kind: 'castNonland',
          free: true,
          controllerSeatId: controller.id,
          sourceCardId: ctx.stackObject.sourceCardId,
          duration: 'endOfCurrentTurn',
          grantedTurnNumber: ctx.turnState.turnNumber,
          onePerCardTypeGroupId: groupId,
        }
        controller.exileCards.push(card)
        ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: controller.id, cardName: card.name, fromZone: 'library' })
      }
      const lands = exiled.filter((c) => /\bLand\b/i.test(String(c.type_line ?? '').split('//', 1)[0]))
      if (lands.length === 0) return undefined
      return {
        suspend: {
          stage: 'landChosen',
          state: { landIds: lands.map((c) => c.id) },
          decision: {
            kind: 'chooseCards',
            chooserSeatId: controller.id,
            prompt: "Aminatou's Augury: you may put a land card from among the exiled cards onto the battlefield.",
            min: 0,
            max: 1,
            cards: lands.map((c) => ({ cardId: c.id, name: c.name, typeLine: c.type_line, zone: 'exile', ownerSeatId: controller.id })),
            optional: true,
          },
        },
      }
    }

    const pickedIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
    if (pickedIds.length > 0) {
      const idx = (controller.exileCards ?? []).findIndex((c) => c.id === pickedIds[0])
      if (idx !== -1) {
        const [land] = controller.exileCards.splice(idx, 1)
        delete land.landImpulsePermission
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, land, ctx.events, 'exile')
      }
    }
    return undefined
  },
  describe: () => "Aminatou's Augury exile top 8, optional land onto battlefield, one free cast per card type UEOT",
})

// ---------------------------------------------------------------------------
// 39. Tempt with Mayhem (#78): each opponent may copy target instant/sorcery; you copy 1 + accepted count
// ---------------------------------------------------------------------------
const p64fTemptWithMayhem = defineAdaptedOp({
  op: 'p64fTemptWithMayhem',
  decides: true,
  fields: {
    stackSlot: string({ maxLength: 64 }),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const targetStackId = ctx.stackObject?.[step.stackSlot] ?? ctx.stackObject?.targets?.[0]?.stackObjectId
    const targetSpell = (ctx.turnState.stack ?? []).find((s) => s.id === targetStackId && s.kind === 'spell')
    if (!targetSpell) return undefined

    const opps = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id).filter((s) => s.id !== controller.id)
    const state = resume.state ? { ...resume.state } : { oppIds: opps.map((s) => s.id), idx: 0, accepted: 0 }

    if (resume.stage === 'oppDecided') {
      const oppId = state.oppIds[state.idx]
      if (resume.answer?.choice === true || resume.answer?.value === 'yes') {
        state.accepted += 1
        ctx.bindings.__temptCopier = { seatId: oppId }
        copyStackObject.execute(ctx, {
          op: 'copyStackObject',
          stackObjectId: step.stackSlot,
          require: 'instantOrSorcery',
          anyController: true,
          mayChooseNewTargets: true,
          for: { binding: '__temptCopier' },
          count: 1,
        })
      }
      state.idx += 1
    }

    if (state.idx < state.oppIds.length) {
      const oppId = state.oppIds[state.idx]
      return {
        suspend: {
          stage: 'oppDecided',
          state,
          decision: {
            kind: 'may',
            chooserSeatId: oppId,
            prompt: `Tempt with Mayhem: copy ${targetSpell.cardSnapshot?.name ?? targetSpell.label}?`,
            yesLabel: 'Copy spell',
            noLabel: 'Decline',
          },
        },
      }
    }

    const totalForYou = 1 + state.accepted
    copyStackObject.execute(ctx, {
      op: 'copyStackObject',
      stackObjectId: step.stackSlot,
      require: 'instantOrSorcery',
      anyController: true,
      mayChooseNewTargets: true,
      count: totalForYou,
    })
    return undefined
  },
  describe: () => 'Tempt with Mayhem tempting offer spell copying',
})

// ---------------------------------------------------------------------------
// 24. Chainer, Nightmare Adept (#49): may cast one creature spell from your graveyard this turn
// ---------------------------------------------------------------------------
const p65bChainerGraveyardCreatureCast = defineOp({
  op: 'p65bChainerGraveyardCreatureCast',
  fields: {},
  execute(ctx) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    addPlayerEffect(ctx.turnState, {
      kind: 'chainerGraveyardCreatureCast',
      seatId: seat.id,
      expires: 'endOfTurn',
      remaining: 1,
    })
    return undefined
  },
  describe: () => 'you may cast a creature spell from your graveyard this turn',
})

export const SPELLS_FREE_CAST_AND_GRAVEYARD_OPS = [
  addHavengulLichPermission,
  exchangeControlWithSpell,
  exileNonCastCreaturesThisTurn,
  grantCourtFreeCastThisTurn,
  p64aNextSpellFreeThisTurn,
  p64dApexObservatoryNextFreeCast,
  p64eBaralAndKariZev,
  p64eEndlessDetour,
  p64eMemoryVampireEvidence,
  p64eOfferFreeCastFromGraveyard,
  p64eSoulSculptor,
  p64eSoundwaveCastAndConvert,
  p64fAminatousAugury,
  p64fTemptWithMayhem,
  p65bChainerGraveyardCreatureCast,
]
