// Comprehensive Rules domain effect operations: combat-attack-block.

import { canBlockAttacker } from '../../../combat-rules/legality.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { exilePermanentForRules } from '../../../rules-state.mjs'
import { putCardIntoGraveyard, returnCardToGraveyardUnmoved } from '../../../rules-state/graveyard-moves.mjs'
import { adjustPermanentCounter } from '../../../rules-state/rules-counters.mjs'
import { createTokensForRules } from '../../../rules-state/rules-tokens.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { shuffleCards } from '../../../table/library-actions.mjs'
import { activatedAbility } from '../../ability-builders.mjs'
import { createDelayedTrigger, createReflexiveTrigger } from '../../delayed.mjs'
import { attackerHadOtherBlockerThisCombat, recordAttackerBlockerThisCombat } from '../../domains/combat-runtime.mjs'
import { setBrutalHordechiefCombatEffect } from '../../domains/combat-statics.mjs'
import { incrementAbilityResolutionCountThisTurn } from '../../domains/turn-event-tracking.mjs'
import { OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { boolean, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  defineAdaptedOp,
  getSourceExits,
  isCreatureCard,
  liveSeatsInTurnOrder,
  normalizeP64fAnswer,
  opponentsInTurnOrder,
  seatsInTurnOrder,
  slotCardId,
  slotSeatId,
  slotVal,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import {
  findCardInZone,
  lookupCardAcrossZones,
  putOntoBattlefieldClean,
  removeFromGraveyard,
  transferLastingControl,
} from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function applyGoad(ctx, card, goaderSeatId) {
  card.goadedBySeatIds ??= {}
  card.goadedBySeatIds[goaderSeatId] = {
    goaderSeatId,
    createdTurnNumber: ctx.turnState.turnNumber ?? 1,
    goaderCompletedTurnsAtCreation: ctx.turnState.completedTurnsBySeatId?.[goaderSeatId] ?? 0,
  }
}

function isLegendaryCard(card) {
  const front = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0]
  return /\bLegendary\b/i.test(front)
}

export const combatBlockerChange = defineOp({
  op: 'combatBlockerChange',
  fields: {
    mode: literal('removeAndUnblock', 'assignBlocker', 'swapBlockers'),
    objects: optional(OBJECT_SET),
    attacker: optional(OBJECT_SET),
    secondAttacker: optional(OBJECT_SET),
    cantBlockThisTurn: optional(boolean()),
    ignoreLegality: optional(boolean()),
  },
  execute(ctx, step) {
    const { seats, turnState } = ctx
    const attackers = turnState.attackers ?? []
    const blockers = turnState.blockers ?? []
    if (step.mode === 'removeAndUnblock') {
      for (const { card } of resolveObjects(ctx, step.objects)) {
        const blockedAttackerIds = blockers.filter((b) => b.cardId === card.id).map((b) => b.attackerId)
        turnState.blockers = (turnState.blockers ?? []).filter((b) => b.cardId !== card.id)
        for (const attack of attackers) {
          if (Array.isArray(attack.blockerOrder)) {
            attack.blockerOrder = attack.blockerOrder.filter((id) => id !== card.id)
          }
          if (blockedAttackerIds.includes(attack.cardId)) {
            const stillBlocked = (turnState.blockers ?? []).some((b) => b.attackerId === attack.cardId)
            if (!stillBlocked && !attackerHadOtherBlockerThisCombat(turnState, attack.cardId, card.id)) {
              delete attack.remainsBlocked
            }
          }
        }
        if (step.cantBlockThisTurn === true) {
          card.cantBlockTurnNumber = turnState.turnNumber
        }
      }
      return undefined
    }
    if (step.mode === 'assignBlocker') {
      const [blocker] = resolveObjects(ctx, step.objects)
      const [attacker] = resolveObjects(ctx, step.attacker)
      if (!blocker || !attacker) return undefined
      const attack = attackers.find((a) => a.cardId === attacker.card.id)
      if (!attack) return undefined
      if (step.ignoreLegality !== true && !canBlockAttacker(seats, turnState, blocker.card, attacker.card, blocker.seat)) return undefined
      if (!(turnState.blockers ?? []).some((b) => b.cardId === blocker.card.id && b.attackerId === attacker.card.id)) {
        turnState.blockers = [...(turnState.blockers ?? []), { cardId: blocker.card.id, attackerId: attacker.card.id }]
        attack.blockerOrder = [...(attack.blockerOrder ?? []), blocker.card.id]
        attack.remainsBlocked = true
        recordAttackerBlockerThisCombat(turnState, attacker.card.id, blocker.card.id)
      }
      return undefined
    }
    if (step.mode === 'swapBlockers') {
      const [first] = resolveObjects(ctx, step.attacker)
      const [second] = resolveObjects(ctx, step.secondAttacker)
      if (!first || !second || first.card.id === second.card.id) return undefined
      const attackA = attackers.find((a) => a.cardId === first.card.id)
      const attackB = attackers.find((a) => a.cardId === second.card.id)
      if (!attackA || !attackB) return undefined
      const blockersAIds = blockers.filter((b) => b.attackerId === first.card.id).map((b) => b.cardId)
      const blockersBIds = blockers.filter((b) => b.attackerId === second.card.id).map((b) => b.cardId)
      for (const bId of blockersAIds) {
        const bFound = findBattlefieldCard(seats, bId)
        if (!bFound || !canBlockAttacker(seats, turnState, bFound.card, second.card, bFound.seat)) return undefined
      }
      for (const bId of blockersBIds) {
        const bFound = findBattlefieldCard(seats, bId)
        if (!bFound || !canBlockAttacker(seats, turnState, bFound.card, first.card, bFound.seat)) return undefined
      }
      const setA = new Set(blockersAIds)
      const setB = new Set(blockersBIds)
      const onlyA = blockersAIds.filter((id) => !setB.has(id))
      const onlyB = blockersBIds.filter((id) => !setA.has(id))
      const nextBlockers = (turnState.blockers ?? []).map((entry) => {
        if (entry.attackerId === first.card.id && onlyA.includes(entry.cardId)) {
          return { ...entry, attackerId: second.card.id }
        }
        if (entry.attackerId === second.card.id && onlyB.includes(entry.cardId)) {
          return { ...entry, attackerId: first.card.id }
        }
        return entry
      })
      turnState.blockers = nextBlockers
      attackA.blockerOrder = nextBlockers.filter((b) => b.attackerId === first.card.id).map((b) => b.cardId)
      attackB.blockerOrder = nextBlockers.filter((b) => b.attackerId === second.card.id).map((b) => b.cardId)
      for (const bId of onlyA) recordAttackerBlockerThisCombat(turnState, second.card.id, bId)
      for (const bId of onlyB) recordAttackerBlockerThisCombat(turnState, first.card.id, bId)
      return undefined
    }
    return undefined
  },
  describe: (step) => `combat blocker change (${step.mode})`,
})

// ---------------------------------------------------------------------------
// 26. Dread Wight: put paralyzation counter on each creature blocking or
//     blocked by source, tap them, doesn't untap while has paralyzation counter,
//     and grant "{4}: Remove a paralyzation counter from this creature."
// ---------------------------------------------------------------------------
export const dreadWightParalyze = defineOp({
  op: 'dreadWightParalyze',
  fields: {},
  execute(ctx) {
    const sourceId = ctx.stackObject.sourceCardId
    if (!sourceId) return undefined
    const targetIds = new Set()
    for (const blocker of ctx.turnState.blockers ?? []) {
      if (blocker.attackerCardId === sourceId && typeof blocker.cardId === 'string') targetIds.add(blocker.cardId)
      if (blocker.cardId === sourceId && typeof blocker.attackerCardId === 'string') targetIds.add(blocker.attackerCardId)
    }
    const removeAbility = activatedAbility({
      kind: 'activated',
      cost: { manaCost: { generic: 4 } },
      effect: [{
        type: 'effectProgram',
        label: 'Remove a paralyzation counter from this creature.',
        program: [{ op: 'removeCounters', objects: { source: true }, counterType: 'paralyzation', amount: 1 }],
      }],
    })
    for (const id of targetIds) {
      const found = findBattlefieldCard(ctx.seats, id)
      if (!found) continue
      adjustPermanentCounter(found.card, 'paralyzation', 1)
      ctx.events.push({ type: 'counter-added', cardId: found.card.id, seatId: found.seat.id, counterType: 'paralyzation', amount: 1 })
      if ((found.card.rotation ?? 0) !== 90) {
        found.card.rotation = 90
        ctx.events.push({ type: 'permanent-became-tapped', cardId: found.card.id, seatId: found.seat.id })
      }
      pushContinuous(ctx, {
        sourceCardId: sourceId,
        targetCardId: found.card.id,
        duration: 'whileTargetHasCounter',
        counterType: 'paralyzation',
        layer: 'ability',
        operation: { type: 'doesNotUntap' },
      })
      found.card.p63dInheritedActivated ??= []
      found.card.p63dInheritedActivated.push({
        exitsAtGrant: found.card.battlefieldExits ?? 0,
        requiresCounterType: 'paralyzation',
        abilities: [structuredClone(removeAbility)],
      })
    }
    return undefined
  },
  describe: () => 'paralyze each creature blocking or blocked by this creature',
})

// ---------------------------------------------------------------------------
// 15. Ravener: target creature must attack target opponent this turn if able
// ---------------------------------------------------------------------------
export const mustAttackPlayerThisTurn = defineOp({
  op: 'mustAttackPlayerThisTurn',
  fields: {
    objects: OBJECT_SET,
    player: PLAYER_REF,
  },
  execute(ctx, step) {
    const defender = resolvePlayer(ctx, step.player)
    if (!defender) return undefined
    for (const { card } of resolveObjects(ctx, step.objects)) {
      card.mustAttackThisTurnTurnNumber = ctx.turnState.turnNumber
      card.mustAttackSeatId = defender.id
    }
    return undefined
  },
  describe: () => 'require creature to attack target player this turn if able',
})

export const oracleEnVecEffect = defineOp({
  op: 'oracleEnVecEffect',
  fields: {
    targetPlayer: PLAYER_REF,
    chosen: OBJECT_SET,
  },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.targetPlayer)
    if (!target) return undefined
    const chosenEntries = resolveObjects(ctx, step.chosen)
    const chosenCardIds = []
    const chosenExits = {}
    for (const { card } of chosenEntries) {
      chosenCardIds.push(card.id)
      chosenExits[card.id] = card.battlefieldExits ?? 0
    }
    ctx.turnState.oracleEnVecEffects ??= []
    ctx.turnState.oracleEnVecEffects.push({
      id: randomUUID(),
      targetSeatId: target.id,
      createdTurnNumber: ctx.turnState.turnNumber ?? 0,
      chosenCardIds,
      chosenExits,
    })
    return undefined
  },
  describe: () => 'apply Oracle en-Vec next-turn attack restrictions',
})

// ---------------------------------------------------------------------------
// 31. Rendmaw, Creaking Nest (#63): Each player creates a tapped 2/2 black Bird with flying, goaded for the rest of the game.
// ---------------------------------------------------------------------------
const p64aRendmawCreateGoadedBirds = defineOp({
  op: 'p64aRendmawCreateGoadedBirds',
  fields: {},
  execute(ctx) {
    const goaderSeatId = ctx.stackObject.controllerSeatId
    const birdToken = {
      name: 'Bird',
      typeLine: 'Token Creature — Bird',
      power: 2,
      toughness: 2,
      colors: ['B'],
      keywords: ['Flying'],
    }
    for (const seat of ctx.seats) {
      if (seat.isEliminated) continue
      const beforeIds = new Set((seat.battlefieldCards ?? []).map((c) => c.id))
      createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        tokenName: 'Bird',
        tokenDefinition: birdToken,
        targetSeatId: seat.id,
        tapped: true,
      }, ctx.events, () => ({ baseCount: 1, count: 1 }))
      for (const perm of seat.battlefieldCards ?? []) {
        if (!beforeIds.has(perm.id)) {
          perm.rotation = 90
          // Goaded for the rest of the game by Rendmaw's controller.
          pushContinuous(ctx, {
            targetCardId: perm.id,
            targetExits: perm.battlefieldExits ?? 0,
            duration: 'permanent',
            layer: 'ability',
            operation: { type: 'goad', goaderSeatId },
          })
        }
      }
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 9. Brutal Hordechief (#30): Creatures your opponents control block this turn
//    if able, and you choose how those creatures block.
// ---------------------------------------------------------------------------
const p64dBrutalHordechiefCombat = defineOp({
  op: 'p64dBrutalHordechiefCombat',
  fields: {},
  execute(ctx) {
    setBrutalHordechiefCombatEffect(ctx.turnState, ctx.stackObject.controllerSeatId)
    return undefined
  },
  describe: () => 'opponents creatures block this turn if able and you choose how they block',
})

// ---------------------------------------------------------------------------
// 6. Jurin, Leading the Charge (#24): Each creature you control attacking a player
//    gets +1/+0 until end of turn for each creature that player controls.
// ---------------------------------------------------------------------------
const p64dJurinAttackBoost = defineOp({
  op: 'p64dJurinAttackBoost',
  fields: {},
  execute(ctx) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const attackers = ctx.turnState?.attackers ?? ctx.turnState?.combat?.attackers ?? []
    for (const att of attackers) {
      const attFound = findBattlefieldCard(ctx.seats, att.cardId)
      if (!attFound || attFound.seat.id !== controllerSeatId) continue
      // Only creatures attacking a player (not a planeswalker or battle).
      if (att.defenderCardId || att.targetPlaneswalkerCardId || att.targetBattleCardId) continue
      const defSeatId = att.defenderSeatId
      const defSeat = ctx.seats.find((s) => s.id === defSeatId && !s.isEliminated)
      if (!defSeat) continue
      let creatureCount = 0
      for (const perm of defSeat.battlefieldCards ?? []) {
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (isCreature(perm, chars)) creatureCount += 1
      }
      if (creatureCount > 0) {
        pushContinuous(ctx, {
          targetCardId: att.cardId,
          sourceCardId: ctx.stackObject.sourceCardId,
          duration: 'untilEndOfTurn',
          layer: 'powerToughnessModify',
          operation: { type: 'modifyPowerToughness', power: creatureCount, toughness: 0 },
        })
      }
    }
    return undefined
  },
  describe: () => 'give each creature you control attacking a player +1/+0 per creature that player controls',
})

// ---------------------------------------------------------------------------
// 15. Meandering Towershell (#40): Exile self; schedule return tapped and
//     attacking at the beginning of declare attackers step on your next turn.
// ---------------------------------------------------------------------------
const p64dMeanderingTowershellExile = defineOp({
  op: 'p64dMeanderingTowershellExile',
  fields: {},
  execute(ctx) {
    const found = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!found) return undefined
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const cardId = found.card.id
    const exRes = exilePermanentForRules(ctx.seats, ctx.turnState, found.card.id)
    if (Array.isArray(exRes?.events)) ctx.events.push(...exRes.events)
    createDelayedTrigger(ctx, {
      label: 'Return Meandering Towershell to the battlefield under your control tapped and attacking.',
      when: { events: ['declare-attackers-begins'], seat: 'you', laterTurn: true },
      program: [{ op: 'p64dReturnExiledTappedAndAttacking', cardId }],
    })
    return undefined
  },
  describe: () => 'exile this creature and return it tapped and attacking at the beginning of declare attackers on your next turn',
})

const p64dReturnExiledTappedAndAttacking = defineOp({
  op: 'p64dReturnExiledTappedAndAttacking',
  decides: true,
  fields: { cardId: string({ maxLength: 64 }) },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const hit = findCardInZone(ctx.seats, step.cardId, 'exileCards')
    if (!hit) return undefined
    const opponents = opponentsInTurnOrder(ctx, controller.id)
    if (opponents.length === 0) return undefined

    let defenderSeatId = opponents.length === 1 ? opponents[0].id : resume.answer?.seatId ?? Number(resume.answer?.value)
    if (!Number.isSafeInteger(defenderSeatId) || !opponents.some((o) => o.id === defenderSeatId)) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `Choose defending player for ${hit.card.name} to enter attacking.`,
          options: opponents.map((o) => ({ value: String(o.id), label: o.name ?? `Seat ${o.id}` })),
        },
        state: {},
      }
    }

    hit.seat.exileCards.splice(hit.idx, 1)
    hit.seat.exileCount = hit.seat.exileCards.length
    const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, hit.card, ctx.events, 'exile')
    if (!entered.ok || !entered.entered) {
      moveCardToExile(hit.seat, hit.card, ctx.events)
      return undefined
    }
    hit.card.rotation = 90
    ctx.turnState.attackers = Array.isArray(ctx.turnState.attackers) ? ctx.turnState.attackers : []
    ctx.turnState.attackers.push({
      cardId: hit.card.id,
      defenderSeatId,
      enteredAttacking: true,
    })
    ctx.events.push({
      type: 'creature-entered-attacking',
      cardId: hit.card.id,
      seatId: controller.id,
      defenderSeatId,
    })
    return undefined
  },
  describe: () => 'return exiled card tapped and attacking',
})

// ---------------------------------------------------------------------------
// 4. The Beamtown Bullies (#5): Target active opponent puts target nonlegendary
//    creature card from your graveyard onto battlefield under their control,
//    gains haste, goad it, exile at next end step.
// ---------------------------------------------------------------------------
const p64eBeamtownBullies = defineOp({
  op: 'p64eBeamtownBullies',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const opp = ctx.seats.find((s) => s.id === slotSeatId(ctx) && !s.isEliminated)
    const cardId = slotCardId(ctx)
    if (!controller || !opp || typeof cardId !== 'string') return undefined
    const card = removeFromGraveyard(controller, cardId)
    if (!card || !isCreatureCard(card) || isLegendaryCard(card)) {
      if (card) putCardIntoGraveyard(controller, card, { from: 'graveyard', seats: ctx.seats, turnState: ctx.turnState })
      return undefined
    }
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id
    if (!putOntoBattlefieldClean(ctx, card, opp, 'graveyard')) {
      returnCardToGraveyardUnmoved(controller, card)
      return undefined
    }
    pushContinuous(ctx, {
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: controller.id,
      duration: 'permanent',
      affectedCardIds: [card.id],
      affectedExits: { [card.id]: card.battlefieldExits ?? 0 },
      layer: 'ability',
      operation: { type: 'addKeywords', keywords: ['Haste'] },
    })
    applyGoad(ctx, card, controller.id)
    createDelayedTrigger(ctx, {
      when: { events: ['turn-end-step-begins'] },
      label: `Exile ${card.name} at the beginning of the next end step.`,
      program: [{
        op: 'p64eExileBattlefieldCardIfSameObject',
        cardId: card.id,
        expectedExits: card.battlefieldExits ?? 0,
      }],
    })
    return undefined
  },
  describe: () => 'The Beamtown Bullies reanimate under active opponent, haste, goad, exile at end step',
})

const p64eGoadTargetCreature = defineOp({
  op: 'p64eGoadTargetCreature',
  fields: {},
  execute(ctx) {
    const live = findBattlefieldCard(ctx.seats, slotCardId(ctx))
    if (!live) return undefined
    applyGoad(ctx, live.card, ctx.stackObject.controllerSeatId)
    return undefined
  },
  describe: () => 'goad target creature',
})

// ---------------------------------------------------------------------------
// 42. Whipgrass Entangler (#26): Grant attack/block tax {1} per Cleric until EOT.
// ---------------------------------------------------------------------------
const p64eGrantWhipgrassClericTax = defineOp({
  op: 'p64eGrantWhipgrassClericTax',
  fields: {},
  execute(ctx) {
    const live = findBattlefieldCard(ctx.seats, slotCardId(ctx))
    if (!live) return undefined
    if (live.card.whipgrassClericTaxTurnNumber === ctx.turnState.turnNumber) {
      live.card.whipgrassClericTaxStacks = (live.card.whipgrassClericTaxStacks ?? 1) + 1
    } else {
      live.card.whipgrassClericTaxTurnNumber = ctx.turnState.turnNumber
      live.card.whipgrassClericTaxStacks = 1
    }
    return undefined
  },
  describe: () => 'grant Whipgrass Entangler Cleric attack/block tax until EOT',
})

// ---------------------------------------------------------------------------
// 49. Kitt Kanto, Mayhem Diva (#53): May tap two untapped creatures you control;
//     when you do, reflexive trigger gives target creature active player controls
//     +2/+2 and trample until EOT and goads it.
// ---------------------------------------------------------------------------
const p64eKittKantoCombat = defineOp({
  op: 'p64eKittKantoCombat',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const activeSeatId = ctx.turnState.activeSeatId
    if (!controller || !Number.isSafeInteger(activeSeatId)) return undefined
    const untappedCreatures = (controller.battlefieldCards ?? []).filter((p) =>
      (p.rotation ?? 0) === 0
      && isCreature(p, deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
    if (!resume?.state) {
      if (untappedCreatures.length < 2) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Kitt Kanto: you may tap two untapped creatures you control.',
          min: 0,
          max: 2,
          options: untappedCreatures.map((p) => ({ id: p.id, name: String(p.name ?? 'Card').slice(0, 200), seatId: p.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
        },
        state: { activeSeatId },
      }
    }
    const pickedIds = (resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []).slice(0, 2)
    if (pickedIds.length < 2) return undefined
    let tappedCount = 0
    for (const id of pickedIds) {
      const live = findBattlefieldCard(ctx.seats, id)
      if (live && live.seat.id === controller.id && (live.card.rotation ?? 0) === 0) {
        live.card.rotation = 90
        tappedCount += 1
        ctx.events.push({ type: 'permanent-became-tapped', cardId: live.card.id, seatId: controller.id, name: live.card.name, typeLine: live.card.type_line })
      }
    }
    if (tappedCount < 2) return undefined
    const targets = [{
      cardId: 'targetCard',
      requirePermanent: true,
      requireCreature: true,
      requireControllerSeatId: resume.state.activeSeatId,
    }]
    createReflexiveTrigger(ctx, {
      label: 'Kitt Kanto: target creature active player controls gets +2/+2, gains trample until EOT, and is goaded.',
      targetKind: 'permanent',
      targets,
      targetCardId: 'targetCard',
      program: [
        { op: 'modify', objects: { card: { slot: 'targetCardId' } }, power: 2, toughness: 2, addKeywords: ['Trample'], duration: 'untilEndOfTurn' },
        { op: 'p64eGoadTargetCreature' },
      ],
    })
    return undefined
  },
  describe: () => 'Kitt Kanto optional tap 2 creatures -> reflexive buff + goad active player creature',
})

// ---------------------------------------------------------------------------
// 46. Rikku, Resourceful Guardian (#14): unblockable by opponents' creatures UEOT & move 1 counter
// ---------------------------------------------------------------------------
const p64fCantBeBlockedByOpponentsUeot = defineAdaptedOp({
  op: 'p64fCantBeBlockedByOpponentsUeot',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    for (const { card } of resolveObjects(ctx, step.objects)) {
      const prev = Array.isArray(card.cantBeBlockedByOpponentsOfSeats)
        ? card.cantBeBlockedByOpponentsOfSeats.filter((e) => e.turnNumber === ctx.turnState.turnNumber)
        : []
      card.cantBeBlockedByOpponentsOfSeats = [
        ...prev,
        { seatId: controllerSeatId, turnNumber: ctx.turnState.turnNumber, exits: card.battlefieldExits ?? 0 },
      ]
    }
    return undefined
  },
  describe: () => "mark creature as can't be blocked by creatures your opponents control until end of turn",
})

// ---------------------------------------------------------------------------
// 41. Dack Fayden, Helping Hand (#4): reveal until X creatures, put onto BF, shuffle, goad forever, give to distinct opponents
// ---------------------------------------------------------------------------
const p64fDackFaydenEtb = defineAdaptedOp({
  op: 'p64fDackFaydenEtb',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined

    let state = resume.state
      ? { ...resume.state, remainingOppIds: [...resume.state.remainingOppIds], assignments: [...resume.state.assignments] }
      : null
    if (!state) {
      const opps = liveSeatsInTurnOrder(ctx.seats, ctx.turnState, controller.id).filter((s) => s.id !== controller.id)
      const x = opps.length
      if (x === 0) return undefined
      const deck = controller.mainDeck ?? []
      const revealed = []
      const creatures = []
      while (deck.length > 0 && creatures.length < x) {
        const top = deck.pop()
        revealed.push(top)
        if (/\bCreature\b/i.test(String(top.type_line ?? '').split('//', 1)[0])) {
          creatures.push(top)
        }
      }
      controller.deckCount = deck.length
      if (revealed.length > 0) {
        ctx.events.push({
          type: 'cards-revealed',
          seatId: controller.id,
          cardIds: revealed.map((c) => c.id),
          cardNames: revealed.map((c) => c.name),
        })
      }
      const rest = revealed.filter((c) => !creatures.includes(c))
      const enteredIds = []
      for (const c of creatures) {
        const res = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, c, ctx.events, 'library')
        if (res?.entered !== false) {
          c.goadedBySeatId = controller.id
          c.goadedUntilTurnNumber = 999999
          c.goadedForGame = true
          c.goadedBySeatIds = [...new Set([...(c.goadedBySeatIds ?? []), controller.id])]
          enteredIds.push(c.id)
        }
      }
      deck.push(...rest)
      if (deck.length > 1) shuffleCards(deck)
      controller.deckCount = deck.length
      ctx.events.push({ type: 'library-shuffled', seatId: controller.id })
      if (enteredIds.length === 0) return undefined
      state = {
        enteredIds,
        idx: 0,
        remainingOppIds: opps.map((s) => s.id),
        assignments: [],
      }
    } else if (resume.stage === 'pickOpp') {
      const cardId = state.enteredIds[state.idx]
      const chosenOppId = Number.isSafeInteger(resume.answer?.seatId) && state.remainingOppIds.includes(resume.answer.seatId)
        ? resume.answer.seatId
        : state.remainingOppIds[0]
      state.assignments.push({ cardId, oppId: chosenOppId })
      state.remainingOppIds = state.remainingOppIds.filter((id) => id !== chosenOppId)
      state.idx += 1
    }

    while (state.idx < state.enteredIds.length && state.remainingOppIds.length > 0) {
      const cardId = state.enteredIds[state.idx]
      if (state.remainingOppIds.length === 1) {
        state.assignments.push({ cardId, oppId: state.remainingOppIds[0] })
        state.remainingOppIds = []
        state.idx += 1
        continue
      }
      const card = findBattlefieldCard(ctx.seats, cardId)?.card
      return {
        suspend: {
          stage: 'pickOpp',
          state,
          decision: {
            kind: 'choosePlayer',
            chooserSeatId: controller.id,
            prompt: `Dack Fayden, Helping Hand: choose a different opponent to gain control of ${card?.name ?? 'this creature'}.`,
            seatIds: state.remainingOppIds,
          },
        },
      }
    }

    for (const { cardId, oppId } of state.assignments) {
      const found = findBattlefieldCard(ctx.seats, cardId)
      const opp = ctx.seats.find((s) => s.id === oppId && !s.isEliminated)
      if (found && opp) {
        transferLastingControl(ctx, found.card, found.seat, opp)
      }
    }
    return undefined
  },
  describe: () => 'Dack Fayden reveal X creatures, enter goaded for game, assign to distinct opponents',
})

// ============================================================================
// #90 Dazzling Beauty: Target unblocked attacking creature becomes blocked.
//     Draw a card at the beginning of the next turn's upkeep.
// ============================================================================
const p65aDazzlingBeautyBlock = defineOp({
  op: 'p65aDazzlingBeautyBlock',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    for (const entry of resolveObjects(ctx, step.objects)) {
      const attacker = (ctx.turnState.attackers ?? []).find((a) => a.cardId === entry.card.id)
      if (attacker) {
        attacker.blocked = true
        attacker.isBlocked = true
      }
      entry.card.isBlocked = true
      ctx.turnState.blockedAttackerIds ??= []
      if (!ctx.turnState.blockedAttackerIds.includes(entry.card.id)) {
        ctx.turnState.blockedAttackerIds.push(entry.card.id)
      }
      ctx.events.push({
        type: 'creature-became-blocked',
        seatId: entry.seat.id,
        cardId: entry.card.id,
        cardName: entry.card.name,
      })
    }
    createDelayedTrigger(ctx, {
      label: "Dazzling Beauty: Draw a card at the beginning of the next turn's upkeep.",
      when: { events: ['turn-upkeep-begins'], nextTurnOnly: true },
      program: [{ op: 'draw', players: 'you', amount: 1 }],
    })
    return undefined
  },
})

// ============================================================================
// #61 Lethal Exploit: Target creature gets -2/-2 EOT, plus -1/-1 for each
//     modified creature you controlled as you cast this spell.
// ============================================================================
const p65aLethalExploit = defineOp({
  op: 'p65aLethalExploit',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    const modCount = Number.isSafeInteger(ctx.stackObject.p65aModifiedAtCast) ? ctx.stackObject.p65aModifiedAtCast : 0
    const delta = -(2 + Math.max(0, modCount))
    for (const entry of resolveObjects(ctx, step.objects)) {
      pushContinuous(ctx, {
        targetCardId: entry.card.id,
        targetExits: entry.card.battlefieldExits ?? 0,
        duration: 'untilEndOfTurn',
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
        layer: 'powerToughnessModify',
        operation: { type: 'modifyPowerToughness', power: delta, toughness: delta },
      })
    }
    return undefined
  },
})

// ============================================================================
// #86 Sizzling Soloist: Target creature an opponent controls can't block this
//     turn. If this is the second time this ability has resolved this turn,
//     that creature attacks during its controller's next combat phase if able.
// ============================================================================
const p65aSizzlingSoloist = defineOp({
  op: 'p65aSizzlingSoloist',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    const exits = getSourceExits(ctx)
    const count = incrementAbilityResolutionCountThisTurn(ctx.turnState, ctx.stackObject.sourceCardId, exits, 'sizzlingSoloist')
    for (const entry of resolveObjects(ctx, step.objects)) {
      pushContinuous(ctx, {
        targetCardId: entry.card.id,
        targetExits: entry.card.battlefieldExits ?? 0,
        duration: 'untilEndOfTurn',
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
        layer: 'ability',
        operation: { type: 'cantBlock' },
      })
      if (count === 2) {
        entry.card.mustAttackNextCombat = {
          controllerSeatId: entry.seat.id,
          createdTurnNumber: ctx.turnState.turnNumber ?? 1,
          exits: entry.card.battlefieldExits ?? 0,
        }
        pushContinuous(ctx, {
          targetCardId: entry.card.id,
          targetExits: entry.card.battlefieldExits ?? 0,
          duration: 'untilControllersNextCombat',
          createdTurnNumber: ctx.turnState.turnNumber ?? 1,
          layer: 'ability',
          operation: { type: 'mustAttack' },
        })
      }
    }
    return undefined
  },
})

export const COMBAT_ATTACKERS_AND_GOAD_OPS = [
  combatBlockerChange,
  dreadWightParalyze,
  mustAttackPlayerThisTurn,
  oracleEnVecEffect,
  p64aRendmawCreateGoadedBirds,
  p64dBrutalHordechiefCombat,
  p64dJurinAttackBoost,
  p64dMeanderingTowershellExile,
  p64dReturnExiledTappedAndAttacking,
  p64eBeamtownBullies,
  p64eGoadTargetCreature,
  p64eGrantWhipgrassClericTax,
  p64eKittKantoCombat,
  p64fCantBeBlockedByOpponentsUeot,
  p64fDackFaydenEtb,
  p65aDazzlingBeautyBlock,
  p65aLethalExploit,
  p65aSizzlingSoloist,
]
