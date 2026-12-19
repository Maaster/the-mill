// Comprehensive Rules domain effect operations: combat-attack-block.

import { getCardSpell } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { destroyPermanentForRules, getRuntimeArray, sacrificePermanentForRules } from '../../../rules-state.mjs'
import { noteTemporaryControl } from '../../../rules-state/control-effects.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { flipCoinForPlayer } from '../../../rules-state/random-events.mjs'
import { getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { getLastCombatAttackedSeatId } from '../../domains/choices-and-players.mjs'
import {
  didCreatureAttackThisTurnP65f,
  registerIslandSanctuaryShield,
  registerTauntForNextTurn,
  setRagingRiverCombat,
} from '../../domains/combat-and-damage-shields.mjs'
import { countAkromaKeywords } from '../../domains/cost-and-static-modifiers.mjs'
import { getMultiChosenCardNames, recordMultiChosenCardName } from '../../domains/mana-rules.mjs'
import { activateCamouflageThisTurn, recordStandOrFallAllowedBlockers } from '../../domains/zone-statics-and-locks.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { attackTargetOptions } from '../tokens.mjs'
import { getAllOpponents, readBoundCardIds, readBoundString, selectedIdsFromAnswer } from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { movePermanentControl, putCardInExile } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function askNextZethi(ctx, seat, queue, index) {
  while (index < queue.length) {
    const item = queue[index]
    let orig = null
    for (const s of ctx.seats) {
      const hit = (s.exileCards ?? []).find((c) => c.id === item.id)
      if (hit) { orig = hit; break }
    }
    if (!orig) { index += 1; continue }
    const spellDef = getCardSpell(orig)
    const manaCost = spellDef?.manaCost ?? spellDef?.cost?.mana ?? { generic: Number.isSafeInteger(orig.cmc) ? orig.cmc : 0 }
    if (!getManaPayment(seat, manaCost)) { index += 1; continue }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: seat.id,
        prompt: `Zethi, Arcane Blademaster: Cast the copy of ${orig.name}?`,
        options: [
          { value: 'cast', label: `Cast copy of ${orig.name}` },
          { value: 'decline', label: 'Decline' },
        ],
      },
      state: { queue, index },
    }
  }
  return undefined
}

// ============================================================================
// #72 Zethi, Arcane Blademaster: Whenever Zethi attacks, copy each exiled card
//     you own with a kick counter on it. You may cast the copies.
// ============================================================================
const p65aZethiAttack = defineOp({
  op: 'p65aZethiAttack',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined

    const collectKickCards = () => {
      const list = []
      for (const s of ctx.seats) {
        for (const c of s.exileCards ?? []) {
          if ((c.ownerSeatId ?? s.id) !== seat.id) continue
          if (getCounterAmount(c, 'kick') > 0) list.push(c)
        }
      }
      return list
    }

    if (resume?.state) {
      const { queue, index } = resume.state
      const choice = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      const item = queue[index]
      if (choice === 'cast' && item) {
        const orig = collectKickCards().find((c) => c.id === item.id)
        if (orig) {
          const spellDef = getCardSpell(orig)
          const manaCost = spellDef?.manaCost ?? spellDef?.cost?.mana ?? { generic: Number.isSafeInteger(orig.cmc) ? orig.cmc : 0 }
          const payment = getManaPayment(seat, manaCost)
          if (payment) {
            spendManaPayment(seat, payment)
            const copySnap = structuredClone(orig)
            copySnap.id = randomUUID()
            copySnap.isCardCopy = true
            const stackCopy = {
              id: randomUUID(),
              kind: 'spell',
              spellCopy: true,
              castFromCopy: true,
              sourceCardId: copySnap.id,
              controllerSeatId: seat.id,
              ownerSeatId: seat.id,
              cardSnapshot: copySnap,
              instructions: structuredClone(spellDef?.instructions ?? spellDef?.effect ?? []),
              targets: [],
            }
            ctx.turnState.stack ??= []
            ctx.turnState.stack.push(stackCopy)
            ctx.events.push({
              type: 'spell-cast',
              seatId: seat.id,
              cardId: copySnap.id,
              cardName: copySnap.name,
              spellType: copySnap.type_line ?? '',
              sourceZone: 'exile',
              castOriginZone: 'exile',
              stackObjectId: stackCopy.id,
              stackObjectSnapshot: structuredClone(stackCopy),
            })
          }
        }
      }
      return askNextZethi(ctx, seat, queue, index + 1)
    }

    const kickCards = collectKickCards()
    if (kickCards.length === 0) return undefined
    const queue = kickCards.map((c) => ({ id: c.id, name: c.name }))
    return askNextZethi(ctx, seat, queue, 0)
  },
})

// ---------------------------------------------------------------------------
// 14. Akroma, Vision of Ixidor (#64): at begin combat, each other creature you control gets +1/+1 per Akroma keyword
// ---------------------------------------------------------------------------
const p65bAkromaCombatBuff = defineOp({
  op: 'p65bAkromaCombatBuff',
  fields: {},
  execute(ctx) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    for (const perm of seat.battlefieldCards ?? []) {
      if (perm.id === ctx.stackObject.sourceCardId) continue
      const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!isCreature(perm, ch)) continue
      const bonus = countAkromaKeywords(ch.keywords)
      if (bonus <= 0) continue
      pushContinuous(ctx, {
        sourceCardId: ctx.stackObject.sourceCardId,
        controllerSeatId: seat.id,
        duration: 'untilEndOfTurn',
        turnNumber: ctx.turnState.turnNumber,
        layer: 'powerToughnessModify',
        targetCardId: perm.id,
        operation: { type: 'modifyPowerToughness', power: bonus, toughness: bonus },
      })
    }
    return undefined
  },
  describe: () => 'give each other creature you control +1/+1 for each listed keyword it has until end of turn',
})

// ============================================================================
// 20. p65cPortalManipulator — Portal Manipulator: redirect targeted attacking
//     creatures so they attack target player
// ============================================================================
const p65cPortalManipulator = defineOp({
  op: 'p65cPortalManipulator',
  fields: {
    targetSeatId: integer({ min: 1 }),
    attackerCardIds: arrayOf(string({ maxLength: 64 }), { min: 0, max: 100 }),
  },
  execute(ctx, step) {
    const targetSeat = ctx.seats.find((s) => s.id === step.targetSeatId && !s.isEliminated)
    if (!targetSeat) return undefined
    const idSet = new Set(step.attackerCardIds)
    for (const attacker of ctx.turnState.attackers ?? []) {
      if (!idSet.has(attacker.cardId)) continue
      const found = findBattlefieldCard(ctx.seats, attacker.cardId)
      if (!found || found.seat.id === targetSeat.id) continue
      attacker.defenderSeatId = targetSeat.id
      delete attacker.defenderPlaneswalkerId
      delete attacker.defenderBattleId
    }
    return undefined
  },
  describe: () => 'redirect attacking creatures to attack target player',
})

// ---------------------------------------------------------------------------
// 25. Random opponent must-attack (#37, #40, #41, #46, #47)
// ---------------------------------------------------------------------------
const p65dChooseRandomOpponentMustAttack = defineOp({
  op: 'p65dChooseRandomOpponentMustAttack',
  fields: {
    excludeLastCombatAttacked: optional(boolean()),
    tapIfNone: optional(boolean()),
  },
  execute(ctx, step) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!live) return undefined
    let opponents = (ctx.seats ?? []).filter((s) => s && !s.isEliminated && s.id !== controllerSeatId)
    if (step.excludeLastCombatAttacked === true) {
      const lastSeatId = getLastCombatAttackedSeatId(live)
      if (Number.isSafeInteger(lastSeatId)) {
        opponents = opponents.filter((s) => s.id !== lastSeatId)
      }
    }
    if (opponents.length === 0) {
      if (step.tapIfNone === true) {
        live.rotation = 90
        ctx.events.push({ type: 'permanent-tapped', cardId: live.id, seatId: controllerSeatId })
      }
      return undefined
    }
    const chosen = opponents[randomInt(opponents.length)]
    live.mustAttackPlayer = {
      seatId: chosen.id,
      turnNumber: ctx.turnState.turnNumber,
    }
    live.mustAttackSeatId = chosen.id
    live.mustAttackThisTurnTurnNumber = ctx.turnState.turnNumber
    return undefined
  },
  describe: () => 'choose an opponent at random; this creature attacks that player this combat if able',
})

// ---------------------------------------------------------------------------
// 38. Tahngarth, First Mate (#59): opponent gains control until end of combat & attacks same target
// ---------------------------------------------------------------------------
const p65dTahngarthAttack = defineOp({
  op: 'p65dTahngarthAttack',
  decides: true,
  fields: {
    attackerPlayer: PLAYER_REF,
  },
  execute(ctx, step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const attackingOpp = resolvePlayer(ctx, step.attackerPlayer)
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!attackingOpp || !live || live.seat.id !== controllerSeatId) return undefined
    if (live.card.rotation !== 90) return undefined

    const attackers = (ctx.turnState.attackers ?? []).filter((a) => {
      const entry = findBattlefieldCard(ctx.seats, a.cardId)
      return entry && entry.seat.id === attackingOpp.id
    })
    const validTargets = []
    const seen = new Set()
    for (const a of attackers) {
      if (typeof a.defenderCardId === 'string' && !seen.has(`card:${a.defenderCardId}`)) {
        const pw = findBattlefieldCard(ctx.seats, a.defenderCardId)
        if (pw) {
          seen.add(`card:${a.defenderCardId}`)
          validTargets.push({ value: `card:${pw.card.id}:${pw.seat.id}`, label: pw.card.name })
        }
      } else if (Number.isSafeInteger(a.defenderSeatId) && !a.defenderCardId && !seen.has(`seat:${a.defenderSeatId}`)) {
        const defSeat = ctx.seats.find((s) => s.id === a.defenderSeatId && !s.isEliminated)
        if (defSeat) {
          seen.add(`seat:${defSeat.id}`)
          validTargets.push({ value: `seat:${defSeat.id}`, label: defSeat.name ?? `Player ${defSeat.id}` })
        }
      }
    }
    if (validTargets.length === 0) return undefined

    const st = resume.state ? { ...resume.state } : { phase: 'may' }
    if (resume.state) {
      if (st.phase === 'may') {
        if (resume.answer?.value !== 'yes') return undefined
        noteTemporaryControl(live.card, live.seat.id, attackingOpp.id, ctx.turnState.turnNumber)
        live.card.temporaryControlReturnAtEndOfCombat = true
        movePermanentControl(live.seat, attackingOpp, live.card)
        ctx.events.push({ type: 'control-changed', cardId: live.card.id, fromSeatId: controllerSeatId, toSeatId: attackingOpp.id })
        if (validTargets.length === 1) {
          const val = validTargets[0].value
          if (val.startsWith('card:')) {
            const [, pwId, defSeatStr] = val.split(':')
            getRuntimeArray(ctx.turnState, 'attackers').push({ cardId: live.card.id, defenderSeatId: Number(defSeatStr), defenderCardId: pwId })
          } else {
            getRuntimeArray(ctx.turnState, 'attackers').push({ cardId: live.card.id, defenderSeatId: Number(val.slice(5)) })
          }
          return undefined
        }
        st.phase = 'chooseTarget'
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controllerSeatId,
            prompt: 'Choose a player or planeswalker that opponent is attacking for Tahngarth to attack.',
            options: validTargets,
          },
          state: st,
        }
      }
      if (st.phase === 'chooseTarget') {
        const val = String(resume.answer?.value ?? validTargets[0].value)
        if (val.startsWith('card:')) {
          const [, pwId, defSeatStr] = val.split(':')
          getRuntimeArray(ctx.turnState, 'attackers').push({ cardId: live.card.id, defenderSeatId: Number(defSeatStr), defenderCardId: pwId })
        } else {
          getRuntimeArray(ctx.turnState, 'attackers').push({ cardId: live.card.id, defenderSeatId: Number(val.slice(5)) })
        }
        return undefined
      }
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controllerSeatId,
        prompt: `Have ${attackingOpp.name ?? `Player ${attackingOpp.id}`} gain control of Tahngarth until end of combat and attack?`,
        options: [
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ],
      },
      state: st,
    }
  },
  describe: () => 'optionally give Tahngarth to attacking opponent until end of combat attacking their target',
})

// ============================================================================
// #67 Camouflage: Activate declare-blockers pile replacement for this turn.
// ============================================================================
const p65eCamouflageActivate = defineOp({
  op: 'p65eCamouflageActivate',
  fields: {},
  execute(ctx) {
    activateCamouflageThisTurn(ctx.turnState)
    return undefined
  },
  describe: () => 'replace declaring blockers with random pile assignment this turn',
})

// ============================================================================
// #78 Stand or Fall:
//     At beginning of combat on your turn, for each defending player, separate
//     all creatures that player controls into two piles and that player chooses
//     one. Only creatures in the chosen piles can block this turn.
// ============================================================================
const p65eStandOrFall = defineOp({
  op: 'p65eStandOrFall',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    let oppIds = resume?.state?.oppIds ?? getAllOpponents(ctx, you.id).map((s) => s.id)
    let oppIdx = resume?.state?.oppIdx ?? 0
    let subPhase = resume?.state?.subPhase ?? 'start'
    let currentAllIds = resume?.state?.allIds ?? []
    let pile1 = resume?.state?.pile1 ?? []
    let pile2 = resume?.state?.pile2 ?? []

    if (resume?.state) {
      const opp = ctx.seats.find((s) => s.id === oppIds[oppIdx])
      if (subPhase === 'split') {
        const p1Set = new Set(selectedIdsFromAnswer(resume.answer))
        pile1 = currentAllIds.filter((id) => p1Set.has(id))
        pile2 = currentAllIds.filter((id) => !p1Set.has(id))
        const namesOf = (ids) => ids.map((id) => (opp?.battlefieldCards ?? []).find((c) => c.id === id)?.name ?? id).join(', ') || '(empty)'
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: oppIds[oppIdx],
            prompt: 'Stand or Fall: Choose which pile of creatures can block this turn.',
            options: [
              { value: 'pile1', label: `Pile 1: ${namesOf(pile1)}` },
              { value: 'pile2', label: `Pile 2: ${namesOf(pile2)}` },
            ],
          },
          state: { oppIds, oppIdx, subPhase: 'choose', allIds: currentAllIds, pile1, pile2 },
        }
      }
      if (subPhase === 'choose') {
        const chosen = resume.answer?.value === 'pile2' ? pile2 : pile1
        recordStandOrFallAllowedBlockers(ctx.turnState, oppIds[oppIdx], chosen)
        oppIdx += 1
        subPhase = 'start'
      }
    }

    while (oppIdx < oppIds.length) {
      const opp = ctx.seats.find((s) => s.id === oppIds[oppIdx] && !s.isEliminated)
      if (!opp) { oppIdx += 1; continue }
      const creatures = (opp.battlefieldCards ?? []).filter((c) => {
        if (c.isPhasedOut === true) return false
        const ch = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return isCreature(c, ch)
      })
      if (creatures.length === 0) {
        recordStandOrFallAllowedBlockers(ctx.turnState, opp.id, [])
        oppIdx += 1
        continue
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: you.id,
          prompt: `Stand or Fall: Separate all creatures ${opp.playerName ?? 'opponent'} controls into two piles. Choose Pile 1.`,
          min: 0,
          max: creatures.length,
          options: creatures.map((c) => ({ id: c.id, name: c.name, seatId: opp.id })),
        },
        state: { oppIds, oppIdx, subPhase: 'split', allIds: creatures.map((c) => c.id) },
      }
    }
    return undefined
  },
  describe: () => 'for each opponent separate creatures into two piles; only chosen pile can block this turn',
})

const p65fRagingRiverCommit = defineOp({
  op: 'p65fRagingRiverCommit',
  fields: {},
  execute(ctx) {
    const piles = new Map()
    const rawPiles = ctx.bindings.rrPiles
    if (rawPiles && typeof rawPiles === 'object') {
      for (const [k, v] of Object.entries(rawPiles)) {
        piles.set(Number(k), { left: new Set(v?.left ?? []), right: new Set(v?.right ?? []) })
      }
    }
    const choices = new Map()
    const rawChoices = ctx.bindings.rrChoices
    if (rawChoices && typeof rawChoices === 'object') {
      for (const [k, v] of Object.entries(rawChoices)) choices.set(k, v)
    }
    setRagingRiverCombat(ctx.turnState, piles, choices)
    return undefined
  },
  describe: () => 'apply Raging River blocking restrictions for this combat',
})

// ---------------------------------------------------------------------------
// 12. #35 Raging River: pile split & combat blocking restriction
// ---------------------------------------------------------------------------
const p65fRagingRiverInit = defineOp({
  op: 'p65fRagingRiverInit',
  fields: {
    bindDefenders: BINDING_NAME,
    bindAttackers: BINDING_NAME,
  },
  execute(ctx, step) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const defSeatIds = new Set()
    const attackerEntries = []
    for (const att of ctx.turnState.attackers ?? []) {
      const found = findBattlefieldCard(ctx.seats, att.cardId)
      if (!found || found.seat.id !== controllerSeatId) continue
      attackerEntries.push({ cardId: found.card.id, seatId: found.seat.id })
      let defId = att.defenderSeatId
      if (!Number.isSafeInteger(defId) && typeof att.defenderCardId === 'string') {
        defId = findBattlefieldCard(ctx.seats, att.defenderCardId)?.seat.id
      }
      if (Number.isSafeInteger(defId)) defSeatIds.add(defId)
    }
    ctx.bindings[step.bindDefenders] = [...defSeatIds].map((seatId) => ({ seatId }))
    ctx.bindings[step.bindAttackers] = attackerEntries
    ctx.bindings.rrPiles = {}
    ctx.bindings.rrChoices = {}
    return undefined
  },
  describe: () => 'initialize Raging River defenders and attackers',
})

const p65fRagingRiverSaveChoice = defineOp({
  op: 'p65fRagingRiverSaveChoice',
  fields: {
    attackerFrom: BINDING_NAME,
    choiceFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const [cardId] = readBoundCardIds(ctx, step.attackerFrom)
    const choice = readBoundString(ctx, step.choiceFrom)
    if (!cardId || (choice !== 'left' && choice !== 'right')) return undefined
    if (!ctx.bindings.rrChoices || typeof ctx.bindings.rrChoices !== 'object') ctx.bindings.rrChoices = {}
    ctx.bindings.rrChoices[cardId] = choice
    return undefined
  },
  describe: () => 'record left/right pile choice for attacker',
})

const p65fRegisterIslandSanctuary = defineOp({
  op: 'p65fRegisterIslandSanctuary',
  fields: {},
  execute(ctx) {
    registerIslandSanctuaryShield(ctx.turnState, ctx.stackObject.controllerSeatId)
    return undefined
  },
  describe: () => 'apply Island Sanctuary attack restriction until next turn',
})

const p65fRegisterTaunt = defineOp({
  op: 'p65fRegisterTaunt',
  fields: { targetPlayer: PLAYER_REF },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.targetPlayer)
    if (!target) return undefined
    registerTauntForNextTurn(ctx.turnState, target.id, ctx.stackObject.controllerSeatId)
    return undefined
  },
  describe: () => "force target player's creatures to attack you during their next turn",
})

// ---------------------------------------------------------------------------
// 19. #57 Total War: destroy all untapped non-Wall creatures attacking player
//     controls that didn't attack (except those not controlled since turn start)
// ---------------------------------------------------------------------------
const p65fTotalWarDestroy = defineOp({
  op: 'p65fTotalWarDestroy',
  fields: { attackerSeat: PLAYER_REF },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.attackerSeat)
    if (!seat) return undefined
    const turn = ctx.turnState.turnNumber
    const attackingIds = new Set((ctx.turnState.attackers ?? []).map((a) => a.cardId))
    const toDestroy = []
    for (const perm of seat.battlefieldCards ?? []) {
      if ((perm.rotation ?? 0) !== 0) continue // tapped
      if (attackingIds.has(perm.id)) continue
      if (didCreatureAttackThisTurnP65f(ctx.turnState, perm)) continue
      const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!isCreature(perm, ch)) continue
      // Non-Wall
      const sub = String(ch.typeLine ?? perm.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
      if (ch.allCreatureTypes === true || /\bWall\b/i.test(sub)) continue
      // Controlled continuously since beginning of turn
      const enteredTurn = perm.controlledSinceTurnNumber ?? perm.enteredTurnNumber
      if (Number.isSafeInteger(enteredTurn) && enteredTurn >= turn) continue
      toDestroy.push(perm.id)
    }
    for (const id of toDestroy) {
      const res = destroyPermanentForRules(ctx.seats, ctx.turnState, id)
      if (res?.events) ctx.events.push(...res.events)
    }
    return undefined
  },
  describe: () => "destroy untapped non-Wall creatures that didn't attack",
})

// ============================================================================
// 10. Day of the Moon (#62): Multi-chosen-card-name tracker & goad
// ============================================================================
export const recordAndGoadByChosenNames = defineOp({
  op: 'recordAndGoadByChosenNames',
  fields: {
    nameBinding: BINDING_NAME,
  },
  execute(ctx, step) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    const chosen = ctx.bindings[step.nameBinding]?.value ?? ctx.bindings[step.nameBinding]
    if (source && typeof chosen === 'string') {
      recordMultiChosenCardName(source, chosen)
    }
    const names = source ? getMultiChosenCardNames(source) : (typeof chosen === 'string' ? [chosen] : [])
    if (names.length === 0) return undefined
    const nameSet = new Set(names)
    const controllerSeatId = ctx.stackObject.controllerSeatId
    for (const seat of ctx.seats ?? []) {
      for (const card of seat.battlefieldCards ?? []) {
        const ch = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(card, ch)) continue
        const cardName = ch.name ?? card.name
        if (!nameSet.has(cardName)) continue
        card.goadedBySeatIds = [...new Set([...(card.goadedBySeatIds ?? []), controllerSeatId])]
      }
    }
    return undefined
  },
  describe: () => 'record chosen card name and goad all creatures with a chosen name',
})

export const reselectAttackerTargets = defineOp({
  op: 'reselectAttackerTargets',
  decides: true,
  fields: { objects: optional(OBJECT_SET) },
  execute(ctx, step, resume = {}) {
    const attackers = ctx.turnState.attackers ?? []
    const allowedIds = step.objects ? new Set(resolveObjects(ctx, step.objects).map((entry) => entry.card.id)) : null
    const state = resume.state
      ? structuredClone(resume.state)
      : { queue: attackers.map((a) => a.cardId).filter((id) => !allowedIds || allowedIds.has(id)) }
    if (resume.state && resume.answer?.value && resume.state.currentCardId) {
      const attack = attackers.find((a) => a.cardId === resume.state.currentCardId)
      const val = String(resume.answer.value)
      if (attack && val !== '__keep__') {
        if (val.startsWith('seat:')) {
          attack.defenderSeatId = Number(val.slice(5))
          delete attack.defenderCardId
        } else if (val.startsWith('card:')) {
          const targetCardId = val.slice(5)
          const found = findBattlefieldCard(ctx.seats, targetCardId)
          if (found) {
            const typeLine = deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).typeLine ?? ''
            attack.defenderSeatId = /\bBattle\b/i.test(typeLine) ? found.card.battleProtectorSeatId : found.seat.id
            attack.defenderCardId = targetCardId
          }
        }
      }
    }
    while (state.queue.length > 0) {
      const cardId = state.queue.shift()
      const found = findBattlefieldCard(ctx.seats, cardId)
      const attack = attackers.find((a) => a.cardId === cardId)
      if (!found || !attack) continue
      const options = attackTargetOptions(ctx, found.seat.id)
      if (options.length <= 1) continue
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: `Reselect what ${found.card.name} is attacking.`,
          options: [{ value: '__keep__', label: 'Keep current target' }, ...options.map(({ value, label }) => ({ value, label }))],
        },
        state: { queue: state.queue, currentCardId: cardId },
      }
    }
    return undefined
  },
  describe: () => 'reselect attacker targets',
})

// ---------------------------------------------------------------------------
// 27. setCantBlockParityThisTurn (Twins of Discord)
// ---------------------------------------------------------------------------
export const setCantBlockParityThisTurn = defineOp({
  op: 'setCantBlockParityThisTurn',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume.answer?.value === 'odd' || resume.answer?.value === 'even') {
      if (ctx.turnState.cantBlockParityTurnNumber !== ctx.turnState.turnNumber) {
        ctx.turnState.cantBlockParitiesThisTurn = []
        ctx.turnState.cantBlockParityTurnNumber = ctx.turnState.turnNumber
      }
      ctx.turnState.cantBlockParitiesThisTurn ??= []
      if (!ctx.turnState.cantBlockParitiesThisTurn.includes(resume.answer.value)) {
        ctx.turnState.cantBlockParitiesThisTurn.push(resume.answer.value)
      }
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: "Choose odd or even. Creatures with mana value of that quality can't block this turn.",
        options: [
          { value: 'odd', label: 'Odd' },
          { value: 'even', label: 'Even' },
        ],
      },
      state: {},
    }
  },
  describe: () => "choose odd or even; creatures with mana value of that parity can't block this turn",
})

export const setCombatChooser = defineOp({
  op: 'setCombatChooser',
  fields: {
    role: literal('blockers', 'attackers'),
    duration: literal('thisCombat', 'untilEndOfTurn'),
  },
  execute(ctx, step) {
    const kind = step.role === 'blockers' ? 'chooseBlockersOverride' : 'chooseAttackersOverride'
    const expires = step.duration === 'thisCombat' ? 'endOfCombat' : 'endOfTurn'
    addPlayerEffect(ctx.turnState, {
      kind,
      seatId: ctx.stackObject.controllerSeatId,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      expires,
      sourceCardId: ctx.stackObject.sourceCardId,
    })
    return undefined
  },
  describe: (step) => `choose ${step.role} (${step.duration})`,
})

// ---------------------------------------------------------------------------
// 13. Peace Talks: this turn and next turn, no attacks and no spell/activated targets
// ---------------------------------------------------------------------------
export const setPeaceTalksRestriction = defineOp({
  op: 'setPeaceTalksRestriction',
  fields: {},
  execute(ctx) {
    const until = (ctx.turnState.turnNumber ?? 1) + 1
    ctx.turnState.peaceTalksUntilTurnNumber = Math.max(ctx.turnState.peaceTalksUntilTurnNumber ?? 0, until)
    return undefined
  },
  describe: () => 'prohibit attacks and spell/activated targeting this turn and next turn',
})

export const setSameSectorBlocking = defineOp({
  op: 'setSameSectorBlocking',
  fields: {},
  execute(ctx) {
    ctx.turnState.sameSectorBlockOnlyTurnNumber = ctx.turnState.turnNumber
    return undefined
  },
  describe: () => 'restrict blocking to creatures in the same sector this turn',
})

export const COMBAT_BLOCKERS_AND_SECTORS_OPS = [
  p65aZethiAttack,
  p65bAkromaCombatBuff,
  p65cPortalManipulator,
  p65dChooseRandomOpponentMustAttack,
  p65dTahngarthAttack,
  p65eCamouflageActivate,
  p65eStandOrFall,
  p65fRagingRiverCommit,
  p65fRagingRiverInit,
  p65fRagingRiverSaveChoice,
  p65fRegisterIslandSanctuary,
  p65fRegisterTaunt,
  p65fTotalWarDestroy,
  recordAndGoadByChosenNames,
  reselectAttackerTargets,
  setCantBlockParityThisTurn,
  setCombatChooser,
  setPeaceTalksRestriction,
  setSameSectorBlocking,
]
