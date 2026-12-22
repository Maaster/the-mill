// Comprehensive Rules domain effect operations: combat-aura-attach.

import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  isCreature,
  isProtectedFromCard,
} from '../../../rules-characteristics.mjs'
import {
  attachEquipmentToTarget,
  canAuraEnchantCreature,
  putPermanentCardOntoBattlefield,
} from '../../../rules-permanents.mjs'
import { getRuntimeArray } from '../../../rules-state.mjs'
import { returnCardToGraveyardUnmoved } from '../../../rules-state/graveyard-moves.mjs'
import { triggeredAbility } from '../../ability-builders.mjs'
import { attachAuraToPlayer, canAuraEnchantPlayer } from '../../auras.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { markAuraEffectIgnoredThisTurn } from '../../domains/layers-and-text.mjs'
import { liveSourceEntry, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { runResumableDamageBatch } from '../../resumable-events.mjs'
import { integer, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { pickedIds, seatsInTurnOrder } from './op-context-helpers.mjs'
import { findCardInZone, pushContinuous, putCardInHand, putCardsOnLibraryBottomRandom } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

// ============================================================================
// 9. Captain Rex Nebula (#34): Animate into Vehicle artifact with MV P/T, Crew 2, Crash Land
// ============================================================================
export const animateIntoVehicle = defineOp({
  op: 'animateIntoVehicle',
  fields: {
    card: string({ maxLength: 64 }),
    crew: integer({ min: 1, max: 20 }),
  },
  execute(ctx, step) {
    const found = findBattlefieldCard(ctx.seats, step.card)
    if (!found) return undefined
    const mv = Math.max(0, Number.isSafeInteger(found.card.cmc) ? found.card.cmc : 0)
    const effects = getRuntimeArray(ctx.turnState, 'continuousEffects')
    const baseTs = ctx.turnState.nextEffectTimestamp ?? 1
    // CR 205.1a: "becomes a Vehicle artifact" replaces card types with Artifact and sets subtype Vehicle (preserving supertypes)
    const frontTypes = String(found.card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
    const supertypes = frontTypes.split(/\s+/).filter((w) => /^(Legendary|Basic|Snow|World)$/i.test(w))
    const vehicleTypeLine = [...supertypes, 'Artifact', '—', 'Vehicle'].join(' ')
    effects.push(
      {
        id: randomUUID(),
        targetCardId: found.card.id,
        layer: 'type',
        operation: { type: 'setTypeLine', typeLine: vehicleTypeLine },
        duration: 'untilEndOfTurn',
        timestamp: baseTs,
      },
      {
        id: randomUUID(),
        targetCardId: found.card.id,
        layer: 'powerToughnessSet',
        operation: { type: 'setPowerToughness', power: mv, toughness: mv },
        duration: 'untilEndOfTurn',
        timestamp: baseTs + 1,
      },
    )
    const exitsAtGrant = Number.isSafeInteger(found.card.battlefieldExits) ? found.card.battlefieldExits : 0
    found.card.temporaryCrewGrants = [
      ...(found.card.temporaryCrewGrants ?? []).filter((g) => g.untilTurnNumber >= ctx.turnState.turnNumber && g.exitsAtGrant === exitsAtGrant),
      { amount: step.crew, untilTurnNumber: ctx.turnState.turnNumber, exitsAtGrant },
    ]
    // Grant Crash Land trigger until end of turn using canonical copiedTriggeredAbilities format
    const crashTrigger = triggeredAbility({
      kind: 'triggered',
      trigger: 'damageDealt',
      damage: { conditions: { sourceIsSelf: true } },
      effect: [{
        type: 'effectProgram',
        label: 'Crash Land — Roll a d6; if equal to mana value, sacrifice and deal that much damage to any target.',
        program: [
          { op: 'rollDie', sides: 6, bind: 'crashRoll' },
          {
            do: 'if',
            condition: {
              compare: { boundNumber: 'crashRoll' },
              is: 'eq',
              to: { cardCharacteristic: { card: 'source', characteristic: 'manaValue' } },
            },
            then: [
              { op: 'sacrifice', objects: { source: true } },
              {
                do: 'chooseTarget',
                chooser: 'you',
                bind: 'crashTarget',
                prompt: 'Crash Land: choose any target for damage.',
                target: { cardId: 'crashTargetCard', seatId: 'crashTargetSeat', requireAnyDamageTarget: true },
              },
              {
                op: 'dealDamage',
                amount: { boundNumber: 'crashRoll' },
                targetCardId: { binding: 'crashTarget' },
                targetSeatId: { binding: 'crashTarget' },
              },
            ],
          },
        ],
      }],
    })
    const grantedList = Array.isArray(crashTrigger) ? crashTrigger : [crashTrigger]
    found.card.copiedTriggeredAbilities = [
      ...(found.card.copiedTriggeredAbilities ?? []),
      ...grantedList.map((trig) => ({
        ...structuredClone(trig),
        granted: true,
        exitsAtGrant,
        grantedAtTimestamp: baseTs + 2,
        untilTurnNumber: ctx.turnState.turnNumber,
      })),
    ]
    ctx.turnState.nextEffectTimestamp = baseTs + 3
    return undefined
  },
  describe: (step) => `turn permanent into a Vehicle artifact with crew ${step.crew} until end of turn`,
})

// #47 Spellweaver Volute: attach this Aura to another instant card in a graveyard.
export const attachAuraToAnotherGraveyardInstant = defineOp({
  op: 'attachAuraToAnotherGraveyardInstant',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const sourceEntry = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)
    if (!sourceEntry) return undefined
    const prevId = sourceEntry.card.attachedToGraveyardCardId
    const candidates = []
    for (const seat of ctx.seats) {
      if (seat.isEliminated) continue
      for (const card of seat.graveyardCards ?? []) {
        if (card.id === prevId) continue
        if (/\bInstant\b/i.test((card.type_line ?? '').split('//', 1)[0])) {
          candidates.push({ card, seat })
        }
      }
    }
    if (candidates.length === 0) {
      delete sourceEntry.card.attachedToGraveyardCardId
      sourceEntry.card.invalidAuraAttachment = true
      return undefined
    }
    if (candidates.length === 1) {
      sourceEntry.card.attachedToGraveyardCardId = candidates[0].card.id
      delete sourceEntry.card.invalidAuraAttachment
      return undefined
    }
    if (!resume.answer) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: 'Choose another instant card in a graveyard to attach Spellweaver Volute to.',
          options: candidates.map(({ card }) => ({ value: card.id, label: card.name ?? 'Instant' })),
        },
        state: {},
      }
    }
    const chosen = candidates.find(({ card }) => card.id === resume.answer?.value) ?? candidates[0]
    sourceEntry.card.attachedToGraveyardCardId = chosen.card.id
    delete sourceEntry.card.invalidAuraAttachment
    return undefined
  },
  describe: () => 'attach this Aura to another instant card in a graveyard',
})

// ---------------------------------------------------------------------------
// 12. attachGrantingAuraToBound (Shifting Shadow)
// ---------------------------------------------------------------------------
export const attachGrantingAuraToBound = defineOp({
  op: 'attachGrantingAuraToBound',
  fields: {
    to: OBJECT_SET,
  },
  execute(ctx, step) {
    const auraId = ctx.stackObject?.grantingAuraCardId
    if (typeof auraId !== 'string') return undefined
    let auraEntry = findBattlefieldCard(ctx.seats, auraId)
    const [target] = resolveObjects(ctx, step.to)
    if (!target) return undefined
    // CR 704.5m: SBA does not run mid-resolution; if destroying the host detached and moved the
    // granting Aura to its owner's graveyard during this same resolution, keep it on the battlefield.
    if (!auraEntry) {
      for (const seat of ctx.seats) {
        const gyIdx = (seat.graveyardCards ?? []).findIndex((c) => c.id === auraId)
        if (gyIdx >= 0) {
          const [recovered] = seat.graveyardCards.splice(gyIdx, 1)
          seat.graveyardCount = seat.graveyardCards.length
          const controllerSeat = ctx.seats.find((s) => s.id === (recovered.controllerSeatId ?? recovered.ownerSeatId ?? seat.id)) ?? seat
          controllerSeat.battlefieldCards.push(recovered)
          auraEntry = { card: recovered, seat: controllerSeat }
          break
        }
      }
    }
    if (!auraEntry) return undefined
    const targetChars = deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    const auraChars = deriveCardCharacteristics(auraEntry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    if (isProtectedFromCard(targetChars, auraEntry.card, auraChars)) return undefined
    auraEntry.card.attachedToCardId = target.card.id
    delete auraEntry.card.invalidAuraAttachment
    ctx.events.push({ type: 'aura-attached', cardId: auraEntry.card.id, seatId: auraEntry.seat.id, targetCardId: target.card.id })
    return undefined
  },
  describe: () => 'attach the granting Aura to the permanent',
})

// ---------------------------------------------------------------------------
// 6. ignoreAuraEffect (Lost in Thought, Volrath's Curse)
// ---------------------------------------------------------------------------
export const ignoreAuraEffect = defineOp({
  op: 'ignoreAuraEffect',
  fields: {
    player: optional(PLAYER_REF),
  },
  execute(ctx, step) {
    const sourceEntry = liveSourceEntry(ctx)
    if (!sourceEntry) return undefined
    const player = resolvePlayer(ctx, step.player ?? 'you')
    if (!player) return undefined
    const auraExits = Number.isSafeInteger(sourceEntry.card.battlefieldExits) ? sourceEntry.card.battlefieldExits : 0
    markAuraEffectIgnoredThisTurn(ctx.turnState, sourceEntry.card.id, player.id, auraExits)
    ctx.events.push({ type: 'aura-effect-ignored', cardId: sourceEntry.card.id, seatId: player.id })
    return undefined
  },
  describe: () => 'ignore this Aura effect until end of turn',
})

// ---------------------------------------------------------------------------
const p64aReturnAuraAttached = defineOp({
  op: 'p64aReturnAuraAttached',
  fields: {
    auraCardId: string({ maxLength: 64 }),
    targetCardId: string({ maxLength: 64 }),
    targetExits: integer({ min: 0 }),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const host = findBattlefieldCard(ctx.seats, step.targetCardId)
    if (!host || (host.card.battlefieldExits ?? 0) !== step.targetExits) return undefined
    const gy = findCardInZone(ctx.seats, step.auraCardId, 'graveyardCards')
    if (!gy) return undefined
    const [aura] = gy.seat.graveyardCards.splice(gy.idx, 1)
    gy.seat.graveyardCount = gy.seat.graveyardCards.length
    aura.attachedToCardId = host.card.id
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, aura, ctx.events, 'graveyard')
    const placedAura = findBattlefieldCard(ctx.seats, aura.id)
    if (placedAura) {
      placedAura.card.attachedToCardId = host.card.id
      ctx.events.push({ type: 'permanent-became-attached', cardId: placedAura.card.id, seatId: controller.id, targetCardId: host.card.id })
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 8. Aura Barbs (#29): Each enchantment deals 2 damage to its controller, then
//    each Aura attached to a creature deals 2 damage to the creature it's attached to.
// ---------------------------------------------------------------------------
const p64dAuraBarbs = defineOp({
  op: 'p64dAuraBarbs',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    if (resume.state?.phase === 'auras') {
      const res = runResumableDamageBatch(ctx, [], resume, { outerState: { phase: 'auras' } })
      if (res.decision) return res
      return undefined
    }
    if (resume.state?.phase === 'enchantments') {
      const res = runResumableDamageBatch(ctx, [], resume, { outerState: { phase: 'enchantments' } })
      if (res.decision) return res
    } else {
      const enchantments = []
      for (const seat of ctx.seats ?? []) {
        for (const perm of seat.battlefieldCards ?? []) {
          const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          if (/\bEnchantment\b/i.test(chars?.typeLine ?? perm.type_line ?? '')) {
            enchantments.push({
              sourceCardId: perm.id,
              sourceControllerSeatId: seat.id,
              targetSeatId: seat.id,
              amount: 2,
            })
          }
        }
      }
      if (enchantments.length > 0) {
        const res = runResumableDamageBatch(ctx, enchantments, {}, { outerState: { phase: 'enchantments' } })
        if (res.decision) return res
      }
    }
    const aurasOnCreatures = []
    for (const seat of ctx.seats ?? []) {
      for (const perm of seat.battlefieldCards ?? []) {
        if (typeof perm.attachedToCardId !== 'string') continue
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!/\bAura\b/i.test(chars?.typeLine ?? perm.type_line ?? '')) continue
        const host = findBattlefieldCard(ctx.seats, perm.attachedToCardId)
        if (!host) continue
        const hostChars = deriveCardCharacteristics(host.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (isCreature(host.card, hostChars)) {
          aurasOnCreatures.push({
            sourceCardId: perm.id,
            sourceControllerSeatId: seat.id,
            targetCardId: host.card.id,
            amount: 2,
          })
        }
      }
    }
    if (aurasOnCreatures.length > 0) {
      const res = runResumableDamageBatch(ctx, aurasOnCreatures, {}, { outerState: { phase: 'auras' } })
      if (res.decision) return res
    }
    return undefined
  },
  describe: () => 'each enchantment deals 2 damage to its controller, then each Aura attached to a creature deals 2 damage to that creature',
})

// ---------------------------------------------------------------------------
// 2. Bruna, Light of Alabaster (#5): Attach any number of battlefield Auras and
//    put any number of hand/graveyard Aura cards onto the battlefield attached to Bruna.
// ---------------------------------------------------------------------------
const p64dBrunaAttachAuras = defineOp({
  op: 'p64dBrunaAttachAuras',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const bruna = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!controller || !bruna) return undefined
    const phase = resume.state?.phase ?? 'battlefield'

    if (phase === 'battlefield') {
      const bfOptions = []
      for (const seat of ctx.seats ?? []) {
        for (const perm of seat.battlefieldCards ?? []) {
          if (perm.id === bruna.card.id || perm.attachedToCardId === bruna.card.id) continue
          const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          if (!/\bAura\b/i.test(chars?.typeLine ?? perm.type_line ?? '')) continue
          if (!canAuraEnchantCreature(perm, bruna, seat.id, ctx.seats, ctx.turnState)) continue
          bfOptions.push({ id: perm.id, name: perm.name, seatId: seat.id })
        }
      }
      if (!resume.answer && bfOptions.length > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: 'Bruna: Choose any number of Auras on the battlefield to attach to Bruna.',
            min: 0,
            max: bfOptions.length,
            options: bfOptions,
          },
          state: { phase: 'battlefield' },
        }
      }
      const chosenBfIds = pickedIds(resume.answer)
      for (const auraId of chosenBfIds) {
        const found = findBattlefieldCard(ctx.seats, auraId)
        if (!found) continue
        if (!canAuraEnchantCreature(found.card, bruna, found.seat.id, ctx.seats, ctx.turnState)) continue
        attachEquipmentToTarget(ctx.seats, found.card, bruna.card, ctx.events, ctx.turnState, ctx.stackObject, {})
        delete found.card.invalidAuraAttachment
      }
      // Advance to hand/graveyard phase.
      return p64dBrunaAttachAuras.execute(ctx, _step, { state: { phase: 'handOrGraveyard' } })
    }

    // phase === 'handOrGraveyard'
    const zoneOptions = []
    for (const [zoneKey, label] of [['handCards', 'hand'], ['graveyardCards', 'graveyard']]) {
      for (const card of controller[zoneKey] ?? []) {
        if (!/\bAura\b/i.test(card.type_line ?? '')) continue
        if (!canAuraEnchantCreature(card, bruna, controller.id, ctx.seats, ctx.turnState)) continue
        zoneOptions.push({ id: card.id, name: `${card.name} (${label})`, seatId: controller.id })
      }
    }
    if (!resume.answer && zoneOptions.length > 0) {
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Bruna: Choose any number of Aura cards from your hand and/or graveyard to put onto the battlefield attached to Bruna.',
          min: 0,
          max: zoneOptions.length,
          options: zoneOptions,
        },
        state: { phase: 'handOrGraveyard' },
      }
    }
    const chosenZoneIds = pickedIds(resume.answer)
    for (const cardId of chosenZoneIds) {
      const fromHand = findCardInZone([controller], cardId, 'handCards')
      const fromGy = fromHand ? null : findCardInZone([controller], cardId, 'graveyardCards')
      const hit = fromHand ?? fromGy
      if (!hit) continue
      const fromZone = fromHand ? 'hand' : 'graveyard'
      if (!canAuraEnchantCreature(hit.card, bruna, controller.id, ctx.seats, ctx.turnState)) continue
      const arr = fromHand ? controller.handCards : controller.graveyardCards
      arr.splice(hit.idx, 1)
      if (fromHand) controller.handCount = arr.length
      else controller.graveyardCount = arr.length
      const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, hit.card, ctx.events, fromZone)
      if (!entered.ok || !entered.entered) {
        if (fromHand) {
          controller.handCards.push(hit.card)
          controller.handCount = controller.handCards.length
        } else {
          returnCardToGraveyardUnmoved(controller, hit.card)
        }
        continue
      }
      hit.card.attachedToCardId = bruna.card.id
      ctx.events.push({ type: 'aura-attached', cardId: hit.card.id, seatId: controller.id, targetCardId: bruna.card.id })
    }
    return undefined
  },
  describe: () => 'attach any number of Auras to Bruna',
})

// ---------------------------------------------------------------------------
// 18. Earthbind (#54): If enchanted creature has flying, deal 2 damage to it
//     and this Aura gains "Enchanted creature loses flying."
// ---------------------------------------------------------------------------
const p64dEarthbind = defineOp({
  op: 'p64dEarthbind',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    if (resume.state?.__replDamage) {
      const res = runResumableDamageBatch(ctx, [], resume, { outerState: { auraCardId: resume.state.auraCardId } })
      if (res.decision) return res
      pushContinuous(ctx, {
        targetCardId: resume.state.auraCardId,
        sourceCardId: resume.state.auraCardId,
        duration: 'permanent',
        layer: 'ability',
        operation: { type: 'grantEnchantedLosesFlying' },
      })
      return undefined
    }
    const aura = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!aura || typeof aura.card.attachedToCardId !== 'string') return undefined
    const host = findBattlefieldCard(ctx.seats, aura.card.attachedToCardId)
    if (!host) return undefined
    const hostChars = deriveCardCharacteristics(host.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    if (!(hostChars?.keywords ?? []).some((k) => String(k).toLowerCase() === 'flying')) return undefined
    const res = runResumableDamageBatch(ctx, [{
      sourceCardId: aura.card.id,
      sourceControllerSeatId: aura.seat.id,
      targetCardId: host.card.id,
      amount: 2,
    }], {}, { outerState: { auraCardId: aura.card.id } })
    if (res.decision) return res
    // Grant the Aura a permanent continuous effect (while on battlefield) making its enchanted creature lose flying.
    pushContinuous(ctx, {
      targetCardId: aura.card.id,
      sourceCardId: aura.card.id,
      duration: 'permanent',
      layer: 'ability',
      operation: { type: 'grantEnchantedLosesFlying' },
    })
    return undefined
  },
  describe: () => 'deal 2 damage to enchanted flying creature and grant this Aura "Enchanted creature loses flying."',
})

// ---------------------------------------------------------------------------
// 28. Danitha, Benalia's Hope (#73): May put an Aura or Equipment card from
//     hand or graveyard onto the battlefield attached to Danitha.
// ---------------------------------------------------------------------------
const p64dPutAuraOrEquipmentAttached = defineOp({
  op: 'p64dPutAuraOrEquipmentAttached',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const danitha = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!controller || !danitha) return undefined
    const candidates = []
    for (const [zoneKey, label] of [['handCards', 'hand'], ['graveyardCards', 'graveyard']]) {
      for (const card of controller[zoneKey] ?? []) {
        const tl = card.type_line ?? ''
        const isAura = /\bAura\b/i.test(tl)
        const isEquip = /\bEquipment\b/i.test(tl)
        if (!isAura && !isEquip) continue
        if (isAura && !isEquip && !canAuraEnchantCreature(card, danitha, controller.id, ctx.seats, ctx.turnState)) continue
        candidates.push({ id: card.id, name: `${card.name} (${label})`, seatId: controller.id })
      }
    }
    if (candidates.length === 0) return undefined
    if (!resume.answer) {
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: `Danitha: You may put an Aura or Equipment card from your hand or graveyard onto the battlefield attached to ${danitha.card.name}.`,
          min: 0,
          max: 1,
          options: candidates,
        },
        state: {},
      }
    }
    const cardId = resume.answer.cardIds?.[0] ?? null
    if (!cardId) return undefined
    const fromHand = findCardInZone([controller], cardId, 'handCards')
    const fromGy = fromHand ? null : findCardInZone([controller], cardId, 'graveyardCards')
    const hit = fromHand ?? fromGy
    if (!hit) return undefined
    const fromZone = fromHand ? 'hand' : 'graveyard'
    const arr = fromHand ? controller.handCards : controller.graveyardCards
    arr.splice(hit.idx, 1)
    if (fromHand) controller.handCount = arr.length
    else controller.graveyardCount = arr.length
    const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, hit.card, ctx.events, fromZone)
    if (!entered.ok || !entered.entered) {
      if (fromHand) {
        controller.handCards.push(hit.card)
        controller.handCount = controller.handCards.length
      } else {
        returnCardToGraveyardUnmoved(controller, hit.card)
      }
      return undefined
    }
    attachEquipmentToTarget(ctx.seats, hit.card, danitha.card, ctx.events, ctx.turnState, ctx.stackObject, {})
    return undefined
  },
  describe: () => 'put an Aura or Equipment card from hand or graveyard onto the battlefield attached to this creature',
})

// ---------------------------------------------------------------------------
// 3. Retether (#7): Return each Aura card from your graveyard to the battlefield;
//    only creatures can be enchanted this way.
// ---------------------------------------------------------------------------
const p64dRetether = defineOp({
  op: 'p64dRetether',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const creatures = []
    for (const seat of ctx.seats ?? []) {
      for (const perm of seat.battlefieldCards ?? []) {
        const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (isCreature(perm, chars)) creatures.push({ seat, card: perm })
      }
    }
    const queue = resume.state?.queue ?? (controller.graveyardCards ?? [])
      .filter((c) => /\bAura\b/i.test(c.type_line ?? '') && creatures.some((cr) => canAuraEnchantCreature(c, cr, controller.id, ctx.seats, ctx.turnState)))
      .map((c) => c.id)
    const chosenPairs = resume.state?.chosenPairs ? [...resume.state.chosenPairs] : []
    let index = resume.state?.index ?? 0

    if (resume.answer && queue[index]) {
      const hostId = resume.answer.cardIds?.[0] ?? resume.answer.value ?? null
      if (typeof hostId === 'string') chosenPairs.push({ auraId: queue[index], hostId })
      index += 1
    }

    while (index < queue.length) {
      const aura = (controller.graveyardCards ?? []).find((c) => c.id === queue[index])
      if (!aura) { index += 1; continue }
      const legalHosts = creatures.filter((cr) => canAuraEnchantCreature(aura, cr, controller.id, ctx.seats, ctx.turnState))
      if (legalHosts.length === 0) { index += 1; continue }
      if (legalHosts.length === 1) {
        chosenPairs.push({ auraId: aura.id, hostId: legalHosts[0].card.id })
        index += 1
        continue
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: `Retether: Choose a creature for ${aura.name} to enchant.`,
          min: 1,
          max: 1,
          options: legalHosts.map((cr) => ({ id: cr.card.id, name: cr.card.name, seatId: cr.seat.id })),
        },
        state: { queue, chosenPairs, index },
      }
    }

    // Put all chosen Auras onto the battlefield attached to their chosen creatures.
    for (const { auraId, hostId } of chosenPairs) {
      const gyIdx = (controller.graveyardCards ?? []).findIndex((c) => c.id === auraId)
      const host = findBattlefieldCard(ctx.seats, hostId)
      if (gyIdx < 0 || !host) continue
      const aura = controller.graveyardCards[gyIdx]
      if (!canAuraEnchantCreature(aura, host, controller.id, ctx.seats, ctx.turnState)) continue
      controller.graveyardCards.splice(gyIdx, 1)
      controller.graveyardCount = controller.graveyardCards.length
      const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, aura, ctx.events, 'graveyard')
      if (!entered.ok || !entered.entered) {
        returnCardToGraveyardUnmoved(controller, aura)
        continue
      }
      aura.attachedToCardId = host.card.id
      ctx.events.push({ type: 'aura-attached', cardId: aura.id, seatId: controller.id, targetCardId: host.card.id })
    }
    return undefined
  },
  describe: () => 'return each Aura card from your graveyard to the battlefield enchanting a creature',
})

// ---------------------------------------------------------------------------
// 26. Rip, Spawn Hunter (#67): Reveal top X cards (Rip's power); put any number
//     of creature and/or Vehicle cards with different powers into hand; rest on
//     bottom of library in random order.
// ---------------------------------------------------------------------------
const p64dRipReveal = defineOp({
  op: 'p64dRipReveal',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (!resume.state) {
      const rip = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
      const ripChars = rip ? deriveCardCharacteristics(rip.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState) : null
      const power = Number(ripChars?.power ?? rip?.card?.power ?? 0)
      const deck = controller.mainDeck ?? []
      const count = Math.min(Math.max(0, Number.isFinite(power) ? power : 0), deck.length)
      if (count === 0) return undefined
      const revealed = []
      for (let i = 0; i < count; i += 1) revealed.push(deck.pop())
      controller.libraryCount = deck.length
      notePublicReveals(ctx.turnState, controller.id, revealed, ctx.events)
      const eligible = revealed.filter((c) => {
        const tl = c.card_faces?.[0]?.type_line ?? c.type_line ?? ''
        return /\bCreature\b|\bVehicle\b/i.test(tl)
      })
      if (eligible.length === 0) {
        putCardsOnLibraryBottomRandom(controller, revealed)
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Rip, Spawn Hunter: Choose any number of creature and/or Vehicle cards with different powers to put into your hand.',
          min: 0,
          max: eligible.length,
          options: eligible.map((c) => ({ id: c.id, name: `${c.name} (P:${c.power ?? 0})`, seatId: controller.id })),
        },
        state: { revealed },
      }
    }
    const revealed = [...(resume.state.revealed ?? [])]
    const rawIds = pickedIds(resume.answer)
    // Enforce distinct powers among chosen creature/Vehicle cards.
    const usedPowers = new Set()
    const acceptedIds = new Set()
    for (const id of rawIds) {
      const card = revealed.find((c) => c.id === id)
      if (!card) continue
      const tl = card.card_faces?.[0]?.type_line ?? card.type_line ?? ''
      if (!/\bCreature\b|\bVehicle\b/i.test(tl)) continue
      const pVal = Number.isFinite(Number(card.power)) ? Number(card.power) : 0
      if (usedPowers.has(pVal)) continue
      usedPowers.add(pVal)
      acceptedIds.add(id)
    }
    const rest = []
    for (const card of revealed) {
      if (acceptedIds.has(card.id)) putCardInHand(controller, card)
      else rest.push(card)
    }
    putCardsOnLibraryBottomRandom(controller, rest)
    return undefined
  },
  describe: () => 'reveal top X cards, put any number of creature/Vehicle cards with different powers into hand, rest on bottom randomly',
})

const p64dTransformAttachPlayer = defineOp({
  op: 'p64dTransformAttachPlayer',
  decides: true,
  fields: { card: optional(string({ maxLength: 64 })) },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const cardId = step.card ?? ctx.stackObject.sourceCardId
    const perm = findBattlefieldCard(ctx.seats, cardId)
    if (!controller || !perm) return undefined
    const legalSeats = seatsInTurnOrder(ctx, controller.id, { liveOnly: true }).filter((s) =>
      canAuraEnchantPlayer(ctx.seats, ctx.turnState, perm.card, s.id, controller.id))
    if (legalSeats.length === 0) return undefined
    if (!resume.answer) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `${perm.card.name}: Choose a player to attach it to.`,
          options: legalSeats.map((s) => ({ value: String(s.id), label: s.playerName ?? `Seat ${s.id}` })),
        },
        state: {},
      }
    }
    const seatId = Number(resume.answer.value)
    if (Number.isSafeInteger(seatId) && canAuraEnchantPlayer(ctx.seats, ctx.turnState, perm.card, seatId, controller.id)) {
      attachAuraToPlayer(perm.card, seatId)
      ctx.events.push({ type: 'aura-attached-to-player', cardId: perm.card.id, seatId: controller.id, targetSeatId: seatId })
    }
    return undefined
  },
  describe: () => 'attach this transformed Aura to a player',
})

export const COMBAT_AURA_EQUIPMENT_ATTACH_OPS = [
  animateIntoVehicle,
  attachAuraToAnotherGraveyardInstant,
  attachGrantingAuraToBound,
  ignoreAuraEffect,
  p64aReturnAuraAttached,
  p64dAuraBarbs,
  p64dBrunaAttachAuras,
  p64dEarthbind,
  p64dPutAuraOrEquipmentAttached,
  p64dRetether,
  p64dRipReveal,
  p64dTransformAttachPlayer,
]
