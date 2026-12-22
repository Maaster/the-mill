// Comprehensive Rules domain effect operations: shields-prevention-regen.

import { isFaceDownPermanent } from '../../../faces/face-down-identity.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { adjustPermanentCounterForRules, getRuntimeArray } from '../../../rules-state.mjs'
import { noteLinkedControl } from '../../../rules-state/control-effects.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { destroyCreatureForRules, destroyForRules } from '../../../rules-state/rules-destruction.mjs'
import { activatedAbility } from '../../ability-builders.mjs'
import { createDelayedTrigger } from '../../delayed.mjs'
import { getSorcerySpellsCastBySeatThisTurn } from '../../domains/casting-and-spells.mjs'
import { addShadowbaneShield } from '../../domains/choices-and-players.mjs'
import { registerSilhouetteShield } from '../../domains/combat-and-damage-shields.mjs'
import { markAssignsNoCombatDamageThisTurn } from '../../domains/mana-rules.mjs'
import { markCreatureDamageUnpreventableThisTurn } from '../../domains/zone-and-target-rules.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { liveSourceEntry, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { arrayOf, integer, json, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { cardManaValue, defineAdaptedOp, slotCardId } from './op-context-helpers.mjs'
import { destroyP65eCard, movePermanentControl, pushContinuous } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// ---------------------------------------------------------------------------
// 6. Suncleanser: counter prohibitions while source remains on battlefield
// ---------------------------------------------------------------------------
export const grantCounterProhibition = defineOp({
  op: 'grantCounterProhibition',
  fields: {
    objects: optional(OBJECT_SET),
    player: optional(PLAYER_REF),
  },
  execute(ctx, step) {
    let live = liveSourceEntry(ctx)
    if (!live && ctx.stackObject?.controllerSeatId !== undefined) {
      const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId)
      const pending = (controller?.battlefieldCards ?? []).find((c) => c.entryProgramPending === true)
      if (pending) live = { seat: controller, card: pending }
    }
    if (!live) return undefined
    const sourceCardId = live.card.id
    const sourceExits = live.card.battlefieldExits ?? 0
    if (step.objects !== undefined) {
      for (const { card } of resolveObjects(ctx, step.objects)) {
        pushContinuous(ctx, {
          sourceCardId,
          sourceExits,
          targetCardId: card.id,
          duration: 'whileSourceOnBattlefield',
          layer: 'ability',
          operation: { type: 'cantHaveCounters' },
        })
      }
    }
    if (step.player !== undefined) {
      const target = resolvePlayer(ctx, step.player)
      if (target) {
        ctx.turnState.p63dPlayerCantGetCounters ??= []
        ctx.turnState.p63dPlayerCantGetCounters.push({
          seatId: target.id,
          sourceCardId,
          sourceExits,
        })
      }
    }
    return undefined
  },
  describe: () => 'prevent counters while source remains on the battlefield',
})

// ---------------------------------------------------------------------------
// 22. Veil of Summer (#61) & Autumn's Veil (#86): Turn-scoped player shields.
// ---------------------------------------------------------------------------
const p64aAddPlayerShield = defineOp({
  op: 'p64aAddPlayerShield',
  fields: {
    kind: literal('uncounterableSpells', 'hexproofFromColors', 'uncounterableByColorSpells', 'creaturesCantBeTargetedByColorSpells'),
    colors: optional(arrayOf(literal('W', 'U', 'B', 'R', 'G'), { min: 1, max: 5 })),
  },
  execute(ctx, step) {
    addPlayerEffect(ctx.turnState, {
      kind: step.kind,
      seatId: ctx.stackObject.controllerSeatId,
      ...(step.colors ? { colors: [...step.colors] } : {}),
      expires: 'endOfTurn',
      sourceCardId: ctx.stackObject.sourceCardId,
    })
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 36. Whippoorwill (#70): Target creature can't be regenerated this turn;
//     damage to it can't be prevented or redirected this turn; when it dies
//     this turn, exile it.
// ---------------------------------------------------------------------------
const p64eWhippoorwill = defineOp({
  op: 'p64eWhippoorwill',
  fields: {},
  execute(ctx) {
    const live = findBattlefieldCard(ctx.seats, slotCardId(ctx))
    if (!live) return undefined
    live.card.cantRegenerateTurnNumber = ctx.turnState.turnNumber
    markCreatureDamageUnpreventableThisTurn(ctx.turnState, live.card.id, live.card.battlefieldExits ?? 0)
    createDelayedTrigger(ctx, {
      when: { events: ['creature-died'], card: { cardId: live.card.id } },
      expires: 'endOfTurn',
      label: `Whippoorwill: exile ${live.card.name}.`,
      program: [{ op: 'p64eExileCardFromGraveyardIfPresent', cardId: live.card.id }],
    })
    return undefined
  },
  describe: () => 'Whippoorwill cant regenerate, unpreventable damage, dies->exile this turn',
})

// ---------------------------------------------------------------------------
// 27. Blood of the Martyr (#65): optional damage redirect from any creature to you UEOT
// ---------------------------------------------------------------------------
const p64fBloodOfTheMartyrShield = defineAdaptedOp({
  op: 'p64fBloodOfTheMartyrShield',
  fields: {},
  execute(ctx) {
    getRuntimeArray(ctx.turnState, 'replacementEffects').push({
      id: randomUUID(),
      eventType: 'damage',
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      damageRecipient: { permanents: { types: ['Creature'] } },
      duration: 'untilEndOfTurn',
      createdTurnNumber: ctx.turnState.turnNumber,
      operation: { type: 'optionalRedirectSeat', seatId: ctx.stackObject.controllerSeatId },
    })
    return undefined
  },
  describe: () => 'until end of turn, optionally redirect damage from any creature to you',
})

// ---------------------------------------------------------------------------
// 42. Dead Ringers (#5): destroy two target nonblack creatures unless either is a color the other isn't
// ---------------------------------------------------------------------------
const p64fDeadRingers = defineAdaptedOp({
  op: 'p64fDeadRingers',
  fields: {},
  execute(ctx) {
    const id1 = ctx.stackObject?.targetCardId ?? ctx.stackObject?.targets?.[0]?.cardId
    const id2 = ctx.stackObject?.secondTargetCardId ?? ctx.stackObject?.targets?.[1]?.cardId
    if (!id1 || !id2 || id1 === id2) return undefined
    const f1 = findBattlefieldCard(ctx.seats, id1)
    const f2 = findBattlefieldCard(ctx.seats, id2)
    const lki1 = !f1 ? (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e.cardId === id1)?.card : null
    const lki2 = !f2 ? (ctx.turnState?.lastKnownInformation ?? []).findLast((e) => e.cardId === id2)?.card : null
    const c1 = f1 ? deriveCardCharacteristics(f1.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState) : lki1
    const c2 = f2 ? deriveCardCharacteristics(f2.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState) : lki2
    if (!c1 || !c2) return undefined
    const colorsOf = (ch) => new Set((ch?.colors ?? []).map((x) => String(x).toUpperCase()).filter((x) => /^[WUBRG]$/.test(x)))
    const s1 = colorsOf(c1)
    const s2 = colorsOf(c2)
    if (s1.size !== s2.size || [...s1].some((col) => !s2.has(col))) return undefined
    if (f1 && isCreature(f1.card, c1) && !s1.has('B')) {
      destroyForRules(ctx.seats, ctx.turnState, f1, { cantBeRegenerated: true }, ctx.events)
    }
    if (f2 && isCreature(f2.card, c2) && !s2.has('B')) {
      destroyForRules(ctx.seats, ctx.turnState, f2, { cantBeRegenerated: true }, ctx.events)
    }
    return undefined
  },
  describe: () => "Dead Ringers color-equality destruction (can't be regenerated)",
})

// ---------------------------------------------------------------------------
// 22. Bone Shaman (#41): grant creatures dealt damage by this can't be regenerated UEOT
// ---------------------------------------------------------------------------
const p64fGrantCantBeRegeneratedOnDamage = defineAdaptedOp({
  op: 'p64fGrantCantBeRegeneratedOnDamage',
  fields: {},
  execute(ctx) {
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!live) return undefined
    pushContinuous(ctx, {
      sourceCardId: live.card.id,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      targetCardId: live.card.id,
      targetBattlefieldExits: live.card.battlefieldExits ?? 0,
      layer: 'ability',
      duration: 'untilEndOfTurn',
      createdTurnNumber: ctx.turnState.turnNumber,
      operation: { type: 'p64fDamagedBySourceCantRegenerate' },
    })
    return undefined
  },
  describe: () => "grant 'creatures dealt damage by this creature can't be regenerated this turn' until end of turn",
})

// ---------------------------------------------------------------------------
// 25. Stunning Reversal (#59): one-shot game-loss replacement shield this turn
// ---------------------------------------------------------------------------
const p64fStunningReversalShield = defineAdaptedOp({
  op: 'p64fStunningReversalShield',
  fields: {},
  execute(ctx) {
    addPlayerEffect(ctx.turnState, {
      kind: 'stunningReversalNextLoss',
      seatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId,
      expires: 'endOfTurnOrUse',
      createdTurnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => 'add one-shot game-loss replacement shield this turn (draw 7, life becomes 1)',
})

// ---------------------------------------------------------------------------
// 19. Shadowbane (#28): choose a source, prevent next damage from it to you/your creatures, gain life if black
// ---------------------------------------------------------------------------
const p65dShadowbane = defineOp({
  op: 'p65dShadowbane',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    if (resume.state) {
      const val = resume.answer?.value
      if (typeof val === 'string') {
        const bf = findBattlefieldCard(ctx.seats, val)?.card
        addShadowbaneShield(ctx.turnState, {
          controllerSeatId,
          sourceCardId: ctx.stackObject.sourceCardId,
          sourceName: ctx.stackObject.cardSnapshot?.name ?? 'Shadowbane',
          chosenSourceCardId: val,
          chosenSourceExits: bf ? (bf.battlefieldExits ?? 0) : null,
        })
      }
      return undefined
    }
    const opts = []
    const seen = new Set()
    for (const item of ctx.turnState?.stack ?? []) {
      const sid = item.cardSnapshot?.id ?? item.sourceCardId
      if (sid && sid !== ctx.stackObject.sourceCardId && !seen.has(sid)) {
        seen.add(sid)
        opts.push({ value: sid, label: `${item.cardSnapshot?.name ?? item.label ?? 'Spell/Ability'} (Stack)` })
      }
    }
    for (const seat of ctx.seats ?? []) {
      if (!seat || seat.isEliminated) continue
      for (const perm of seat.battlefieldCards ?? []) {
        if (!seen.has(perm.id)) {
          seen.add(perm.id)
          opts.push({ value: perm.id, label: `${perm.name} (Battlefield)` })
        }
      }
    }
    if (opts.length === 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controllerSeatId,
        prompt: 'Choose a source of damage for Shadowbane.',
        options: opts.slice(0, 200),
      },
      state: { phase: 'chooseSource' },
    }
  },
  describe: () => 'choose a source and prevent its next damage to you/your creatures this turn (gain life if black)',
})

// ---------------------------------------------------------------------------
// 42. Shield Broker (#65): put shield counter on target & gain control as long as it has a shield counter
// ---------------------------------------------------------------------------
const p65dShieldBroker = defineOp({
  op: 'p65dShieldBroker',
  fields: { target: OBJECT_SET },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const targets = resolveObjects(ctx, step.target)
    const entry = targets[0]
    if (!entry) return undefined
    adjustPermanentCounterForRules(entry.seat, entry.card, 'shield', 1, ctx.events, ctx.turnState)
    if (getCounterAmount(entry.card, 'shield') > 0 && entry.seat.id !== controller.id) {
      if (deriveCardCharacteristics(entry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).cantChangeControl !== true) {
        noteLinkedControl(entry.card, entry.seat.id, controller.id, `shieldBroker:${randomUUID()}`, {
          anyController: true,
          controlLinkedWhileHasCounter: 'shield',
        })
        movePermanentControl(entry.seat, controller, entry.card, ctx)
      }
    }
    return undefined
  },
  describe: () => 'put a shield counter on target creature and gain control of it for as long as it has a shield counter',
})

const p65eSaprolingBurstLeave = defineOp({
  op: 'p65eSaprolingBurstLeave',
  fields: {},
  execute(ctx) {
    const sourceId = ctx.stackObject.sourceCardId
    const targets = []
    for (const seat of ctx.seats ?? []) {
      for (const perm of seat.battlefieldCards ?? []) {
        if (perm.p65eSaprolingBurstSourceId === sourceId) {
          targets.push(perm.id)
        }
      }
    }
    for (const id of targets) {
      destroyP65eCard(ctx, id, { cantBeRegenerated: true })
    }
    return undefined
  },
  describe: () => 'destroy all tokens created with Saproling Burst without regeneration',
})

// ---------------------------------------------------------------------------
// 14. #40 Silhouette, #43 Soul Echo, #50 Taunt, #21 Island Sanctuary
// ---------------------------------------------------------------------------
const p65fRegisterSilhouette = defineOp({
  op: 'p65fRegisterSilhouette',
  fields: { targetCardId: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const found = findBattlefieldCard(ctx.seats, step.targetCardId)
    if (found) registerSilhouetteShield(ctx.turnState, found.card)
    return undefined
  },
  describe: () => 'prevent damage from spells/abilities targeting that creature this turn',
})

// ---------------------------------------------------------------------------
// 12. Guardian Angel: register repeatable {1} damage prevention special action
// ---------------------------------------------------------------------------
export const registerGuardianAngelAction = defineOp({
  op: 'registerGuardianAngelAction',
  fields: {
    targetCardId: optional(json({ maxLength: 200 })),
    targetSeatId: optional(json({ maxLength: 200 })),
  },
  execute(ctx, step) {
    const targetCardId = typeof step.targetCardId === 'string'
      ? step.targetCardId
      : step.targetCardId?.slot ? ctx.stackObject?.[step.targetCardId.slot] : ctx.stackObject?.targetCardId
    const targetSeatId = Number.isSafeInteger(step.targetSeatId)
      ? step.targetSeatId
      : step.targetSeatId?.slot ? ctx.stackObject?.[step.targetSeatId.slot] : ctx.stackObject?.targetSeatId
    if (!targetCardId && !Number.isSafeInteger(targetSeatId)) return undefined
    ctx.turnState.p63dGuardianAngelActions ??= []
    ctx.turnState.p63dGuardianAngelActions.push({
      id: randomUUID(),
      seatId: ctx.stackObject.controllerSeatId,
      ...(typeof targetCardId === 'string' ? { targetCardId } : {}),
      ...(Number.isSafeInteger(targetSeatId) ? { targetSeatId } : {}),
      turnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => 'register repeatable {1} damage prevention special action until end of turn',
})

// ---------------------------------------------------------------------------
// 4. Sanguine Praetor (#19): destroy each creature with same MV as sacrificed creature
// ---------------------------------------------------------------------------
const p65bSanguinePraetorDestroy = defineOp({
  op: 'p65bSanguinePraetorDestroy',
  fields: {},
  execute(ctx) {
    const paid = (ctx.stackObject?.paidCosts ?? []).find((e) => e?.kind === 'sacrifice' && e.cards?.length > 0)
    const sacCard = paid?.cards?.[0]
    if (!sacCard) return undefined
    const targetMv = cardManaValue(sacCard)
    const victims = []
    for (const seat of ctx.seats ?? []) {
      if (seat.isEliminated) continue
      for (const perm of [...(seat.battlefieldCards ?? [])]) {
        const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(perm, ch)) continue
        const permMv = isFaceDownPermanent(perm) ? 0 : cardManaValue(perm)
        if (permMv === targetMv) {
          victims.push({ card: perm, seat })
        }
      }
    }
    for (const v of victims) {
      if (v.seat.battlefieldCards.includes(v.card)) {
        destroyCreatureForRules(ctx.seats, ctx.turnState, v, {}, ctx.events)
      }
    }
    return undefined
  },
  describe: () => 'destroy each creature with the same mana value as the sacrificed creature',
})

// #60 Backdraft: Choose a player who cast a sorcery this turn; deal half the damage dealt by one of those sorceries, rounded down.
export const backdraftDamage = defineOp({
  op: 'backdraftDamage',
  decides: true,
  fields: {},
  execute(ctx, step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    if (!resume.state) {
      const eligible = (ctx.seats ?? []).filter((s) => !s.isEliminated && getSorcerySpellsCastBySeatThisTurn(ctx.turnState, s.id).castCount > 0)
      if (eligible.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: 'Choose a player who cast a sorcery spell this turn.',
          options: eligible.map((s) => ({ value: String(s.id), label: s.playerName || `Seat ${s.id}` })),
        },
        state: { stage: 'player' },
      }
    }
    if (resume.state.stage === 'player') {
      const seatId = Number(resume.answer?.value)
      const seat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      if (!seat) return undefined
      const { damageEntries } = getSorcerySpellsCastBySeatThisTurn(ctx.turnState, seatId)
      if (damageEntries.length === 0) return undefined
      if (damageEntries.length === 1) {
        const half = Math.floor(damageEntries[0].damage / 2)
        if (half > 0) return { branch: [{ op: 'dealDamage', targetSeatId: seat.id, amount: half }] }
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: 'Choose one of those sorcery spells.',
          options: damageEntries.map((e, idx) => ({ value: String(idx), label: `${e.name} (${e.damage} damage)` })),
        },
        state: { stage: 'spell', seatId, damageEntries },
      }
    }
    if (resume.state.stage === 'spell') {
      const seat = ctx.seats.find((s) => s.id === resume.state.seatId && !s.isEliminated)
      const chosen = resume.state.damageEntries[Number(resume.answer?.value)]
      if (!seat || !chosen) return undefined
      const half = Math.floor(chosen.damage / 2)
      if (half > 0) return { branch: [{ op: 'dealDamage', targetSeatId: seat.id, amount: half }] }
      return undefined
    }
    return undefined
  },
  describe: () => 'deal half a sorcery spell\'s damage this turn to a chosen player',
})

// #46 Fireball: deals X damage divided evenly, rounded down, among any number of targets.
export const fireballDividedDamage = defineOp({
  op: 'fireballDividedDamage',
  fields: {
    amount: QUANTITY,
    targetCardIds: optional(arrayOf(string({ maxLength: 64 }), { min: 0, max: 100 })),
    targetSeatIds: optional(arrayOf(integer(), { min: 0, max: 100 })),
  },
  execute(ctx, step) {
    const x = Math.max(0, evaluateQuantity(ctx, step.amount))
    const cardIds = step.targetCardIds ?? []
    const seatIds = step.targetSeatIds ?? []
    const originalCount = Math.max(ctx.stackObject?.targets?.length ?? 0, cardIds.length + seatIds.length)
    if (originalCount <= 0 || x <= 0) return undefined
    const share = Math.floor(x / originalCount)
    if (share <= 0) return undefined
    const source = ctx.stackObject.cardSnapshot
    const steps = []
    for (const cardId of cardIds) {
      const found = findBattlefieldCard(ctx.seats, cardId)
      if (!found) continue
      steps.push({
        op: 'dealDamage',
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
        ...(source ? { sourceCardSnapshot: source } : {}),
        sourceControllerSeatId: ctx.stackObject.controllerSeatId,
        targetCardId: cardId,
        amount: share,
      })
    }
    for (const seatId of seatIds) {
      const targetSeat = ctx.seats.find((s) => s.id === seatId && !s.isEliminated)
      if (!targetSeat) continue
      steps.push({
        op: 'dealDamage',
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
        ...(source ? { sourceCardSnapshot: source } : {}),
        sourceControllerSeatId: ctx.stackObject.controllerSeatId,
        targetSeatId: seatId,
        amount: share,
      })
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'deal X damage divided evenly rounded down among targets',
})

// #45 Graceful Takedown: each creature in group1 + optional group2 deals damage equal to its power to target creature.
export const gracefulTakedownDamage = defineOp({
  op: 'gracefulTakedownDamage',
  fields: {
    group1CardIds: optional(arrayOf(string({ maxLength: 64 }), { min: 0, max: 100 })),
    group2CardId: optional(string({ maxLength: 64 })),
    defenderCardId: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const defender = findBattlefieldCard(ctx.seats, step.defenderCardId)
    if (!defender) return undefined
    const attackerIds = [
      ...(step.group1CardIds ?? []),
      ...(typeof step.group2CardId === 'string' && step.group2CardId !== 'illegal-target' ? [step.group2CardId] : []),
    ]
    const steps = []
    for (const attackerId of [...new Set(attackerIds)]) {
      const attacker = findBattlefieldCard(ctx.seats, attackerId)
      if (!attacker) continue
      const chars = deriveCardCharacteristics(attacker.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const power = Number.isSafeInteger(chars.power) ? chars.power : 0
      if (power <= 0) continue
      steps.push({
        op: 'dealDamage',
        sourceCardId: attacker.card.id,
        sourceCardSnapshot: attacker.card,
        sourceControllerSeatId: attacker.seat.id,
        targetCardId: defender.card.id,
        amount: power,
      })
    }
    return steps.length > 0 ? { branch: steps } : undefined
  },
  describe: () => 'each targeted creature deals damage equal to its power to target opponent creature',
})

// ---------------------------------------------------------------------------
// 14. Martyrdom: grant activated damage-redirect ability only controller may activate
// ---------------------------------------------------------------------------
export const grantMartyrdomAbility = defineOp({
  op: 'grantMartyrdomAbility',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const granterSeatId = ctx.stackObject.controllerSeatId
    const anyTarget = [{ cardId: 'targetCard', seatId: 'targetSeat', requirePermanent: true, requireAnyDamageTarget: true }]
    const redirectAbility = activatedAbility({
      kind: 'activated',
      cost: { manaCost: { generic: 0 } },
      targets: anyTarget,
      effect: [{
        type: 'effectProgram',
        label: 'The next 1 damage that would be dealt to target creature, planeswalker, or player this turn is dealt to this creature instead.',
        targets: anyTarget,
        targetCardId: 'targetCard',
        targetSeatId: 'targetSeat',
        program: [{
          op: 'addReplacement',
          effect: {
            eventType: 'damage',
            targetCardId: { slot: 'targetCardId' },
            targetSeatId: { slot: 'targetSeatId' },
            duration: 'untilEndOfTurn',
            operation: { type: 'redirect', cardId: 'sourceCard', amount: 1 },
          },
        }],
      }],
    })
    for (const { card } of resolveObjects(ctx, step.objects)) {
      card.p63dInheritedActivated ??= []
      card.p63dInheritedActivated.push({
        exitsAtGrant: card.battlefieldExits ?? 0,
        untilTurnNumber: ctx.turnState.turnNumber,
        onlyActivatorSeatId: granterSeatId,
        abilities: [{ ...structuredClone(redirectAbility), onlyActivatorSeatId: granterSeatId }],
      })
    }
    return undefined
  },
  describe: () => 'grant controller-only damage redirection activated ability until end of turn',
})

// ============================================================================
// 4. Mark creature assigns no combat damage this turn (#28 Pygmy Hippo)
// ============================================================================
export const markNoCombatDamageThisTurn = defineOp({
  op: 'markNoCombatDamageThisTurn',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) {
      markAssignsNoCombatDamageThisTurn(ctx.turnState, card)
    }
    return undefined
  },
  describe: () => 'creature assigns no combat damage this turn',
})

export const SHIELDS_PREVENTION_REGEN_OPS = [
  backdraftDamage,
  fireballDividedDamage,
  gracefulTakedownDamage,
  grantCounterProhibition,
  grantMartyrdomAbility,
  markNoCombatDamageThisTurn,
  p64aAddPlayerShield,
  p64eWhippoorwill,
  p64fBloodOfTheMartyrShield,
  p64fDeadRingers,
  p64fGrantCantBeRegeneratedOnDamage,
  p64fStunningReversalShield,
  p65bSanguinePraetorDestroy,
  p65dShadowbane,
  p65dShieldBroker,
  p65eSaprolingBurstLeave,
  p65fRegisterSilhouette,
  registerGuardianAngelAction,
]
