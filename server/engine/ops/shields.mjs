// Regeneration shields and damage prevention.

import { randomUUID } from 'node:crypto'
import { getRuntimeArray } from '../../rules-state.mjs'
import { OBJECT_FILTER, resolveFilterQuantities } from '../filters.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_SET, resolveObjects, resolvePlayers } from '../refs.mjs'
import { sourceObjectFields } from './effects.mjs'
import { arrayOf, integer, json, literal, object, optional, string } from '../schema.mjs'
import { toReplacementEffects, validReplacementAbility } from '../abilities.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { defineOp } from './define.mjs'
import { addRememberedRegenerationShield } from '../regeneration-and-cost-rules.mjs'

const SHIELD_LIMIT = 999

// Give each permanent one regeneration shield for this turn (rule 701.19).
// A16: with `bind`, each shield remembers this ability ("When it regenerates this way, ..."): the shield ids are bound as
// `{ cardId }` entries for a delayed trigger's `when.card` (event `regeneration-shield-used`); with `gainControl`, the ability's
// controller gains control of the object as that shield regenerates it ("You gain control of that creature if it regenerates this way").
export const regenerate = defineOp({
  op: 'regenerate',
  fields: { objects: OBJECT_SET, bind: optional(BINDING_NAME), gainControl: optional(literal(true)) },
  execute(ctx, step) {
    const shieldIds = []
    for (const { card } of resolveObjects(ctx, step.objects)) {
      const shields = Number.isSafeInteger(card.regenerationShields) ? card.regenerationShields : 0
      card.regenerationShields = Math.min(SHIELD_LIMIT, shields + 1)
      card.regenerationShieldTurnNumber = ctx.turnState.turnNumber
      if (step.bind !== undefined || step.gainControl === true) {
        const shieldId = randomUUID()
        addRememberedRegenerationShield(card, ctx.turnState.turnNumber, shieldId,
          step.gainControl === true ? { gainControlSeatId: ctx.stackObject.controllerSeatId } : {})
        shieldIds.push({ cardId: shieldId })
      }
    }
    if (step.bind !== undefined) ctx.bindings[step.bind] = shieldIds
    return undefined
  },
  describe: () => 'regenerate',
})

// Prevent the next `amount` damage this turn to each permanent in `objects`
// and each player in `players` (one prevention shield each). With
// `chosenTarget`, to the ability's chosen target, a permanent or a player
// ("any target"). Nothing happens for an amount of 0.
export const preventDamage = defineOp({
  op: 'preventDamage',
  fields: {
    objects: optional(OBJECT_SET),
    players: optional(PLAYER_SET),
    chosenTarget: optional(literal(true)),
    targetCardId: optional(string({ maxLength: 64 })),
    targetSeatId: optional(integer()),
    amount: QUANTITY,
    // S3E: "prevent the next N combat damage": only combat damage is prevented.
    combatOnly: optional(literal(true)),
    // SH1: a program run each time some of it is prevented, with the amount
    // bound as `prevented` ("for each 1 damage prevented this way, ...").
    then: optional(json({ maxLength: 4000 })),
  },
  execute(ctx, step) {
    const amount = Math.min(SHIELD_LIMIT, evaluateQuantity(ctx, step.amount))
    if (!Number.isSafeInteger(amount) || amount <= 0) return undefined
    const chosen = step.targetCardId !== undefined || step.targetSeatId !== undefined
      ? { cardId: step.targetCardId, seatId: step.targetSeatId }
      : step.chosenTarget ? (ctx.stackObject.targets ?? [])[0] : null
    const recipients = [
      ...(step.objects ? resolveObjects(ctx, step.objects).map(({ card }) => ({ targetCardId: card.id })) : []),
      ...(step.players ? resolvePlayers(ctx, step.players).map((seat) => ({ targetSeatId: seat.id })) : []),
      ...(typeof chosen?.cardId === 'string'
        ? resolveObjects(ctx, { card: chosen.cardId }).map(({ card }) => ({ targetCardId: card.id }))
        : Number.isSafeInteger(chosen?.seatId)
          ? resolvePlayers(ctx, { seat: chosen.seatId }).map((seat) => ({ targetSeatId: seat.id })) : []),
    ]
    for (const recipient of recipients) {
      getRuntimeArray(ctx.turnState, 'replacementEffects').push({
        id: randomUUID(),
        sourceCardId: ctx.stackObject.sourceCardId,
        ...recipient,
        ...(step.combatOnly ? { combatDamageOnly: true } : {}),
        eventType: 'damage',
        duration: 'untilEndOfTurn',
        remainingAmount: amount,
        operation: { type: 'preventUpToAmount', amount, ...(step.then ? { program: step.then } : {}) },
        ...(step.then ? { controllerSeatId: ctx.stackObject.controllerSeatId } : {}),
        timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    }
    return undefined
  },
  describe: () => 'prevent damage',
})

// Prevent all damage that would be dealt by (`dealtBy`), to (`dealtTo`), or
// to and by each permanent in `objects` this turn; with `combatOnly`, combat
// damage only. The effect is bound to the permanent: it ends if the
// permanent leaves the battlefield.
export const preventAllDamage = defineOp({
  op: 'preventAllDamage',
  fields: {
    objects: optional(OBJECT_SET),
    stackObject: optional(string({ maxLength: 64 })),
    dealtBy: optional(literal(true)),
    dealtTo: optional(literal(true)),
    combatOnly: optional(literal(true)),
    // A8N: "for as long as this permanent remains on the battlefield" (Old Fat Spider Can't See Me).
    duration: optional(literal('untilEndOfTurn', 'whileSourceOnBattlefield')),
    // B10: "You gain life equal to the damage prevented this way" (Hallow).
    then: optional(literal('gainLife')),
  },
  execute(ctx, step) {
    if (!step.dealtBy && !step.dealtTo) return 'Prevent damage dealt by or to the permanent.'
    if (!step.objects && step.stackObject === undefined) return 'Say which permanent or spell has its damage prevented.'
    const duration = step.duration ?? 'untilEndOfTurn'
    // CR 611.2b: if the duration has already ended (source left the battlefield), the effect isn't created.
    if (duration === 'whileSourceOnBattlefield' && resolveObjects(ctx, { source: true }).length === 0) return undefined
    const entries = []
    if (step.objects) {
      for (const { card } of resolveObjects(ctx, step.objects)) {
        const match = step.dealtBy && step.dealtTo ? { damageToOrByCardId: card.id }
          : step.dealtBy ? { damageSourceCardId: card.id } : { targetCardId: card.id }
        entries.push({ ...match, boundCardId: card.id })
      }
    }
    if (step.stackObject !== undefined) {
      if (!step.dealtBy || step.dealtTo) return 'A spell only prevents damage it would deal.'
      const item = (ctx.turnState.stack ?? []).find((entry) => entry.id === step.stackObject)
      const damageSourceCardId = item?.cardSnapshot?.id ?? item?.sourceCardId
      if (typeof damageSourceCardId === 'string') entries.push({ damageSourceCardId })
    }
    for (const match of entries) {
      getRuntimeArray(ctx.turnState, 'replacementEffects').push({
        id: randomUUID(),
        sourceCardId: ctx.stackObject.sourceCardId,
        controllerSeatId: ctx.stackObject.controllerSeatId,
        ...match,
        ...(step.combatOnly ? { combatDamageOnly: true } : {}),
        eventType: 'damage',
        duration,
        ...sourceObjectFields(ctx, { duration, sourceCardId: ctx.stackObject.sourceCardId }),
        operation: step.then === 'gainLife'
          ? { type: 'preventAndGainLife', seatId: ctx.stackObject.controllerSeatId }
          : { type: 'prevent' },
        timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    }
    return undefined
  },
  describe: () => 'prevent all damage',
})

// "Prevent all damage that would be dealt to you this turn by attacking
// creatures", "if a source you control would deal damage to an opponent this
// turn, it deals double that damage instead" (RE3): a damage replacement in the
// native form (engine/abilities.mjs), until end of turn.
export const addDamageReplacement = defineOp({
  op: 'addDamageReplacement',
  // SH1: `once`, "the next time ... would deal damage this turn"; `sourceFrom`, only the bound source's
  // damage ("a source of your choice"); `boundObject`, only damage dealt to the target permanent.
  // B10: `duration`, `remainingAmount`, `modifyAmountBy`, `recipientPlayer`/`recipientIncludePermanents`,
  // `sourceColorFrom`, `saveTarget`.
  fields: { condition: optional(json({ maxLength: 8000 })), modification: json({ maxLength: 2000 }), once: optional(literal(true)),
    sourceFrom: optional(BINDING_NAME), toObject: optional(OBJECT_SET), byObject: optional(OBJECT_SET),
    chosenTarget: optional(literal(true)),
    duration: optional(literal('untilEndOfTurn', 'untilYourNextTurn', 'forTheGame')),
    remainingAmount: optional(QUANTITY),
    modifyAmountBy: optional(QUANTITY),
    recipientPlayer: optional(PLAYER_SET),
    recipientIncludePermanents: optional(literal(true)),
    sourceColorFrom: optional(BINDING_NAME),
    saveTarget: optional(literal(true)) },
  execute(ctx, step) {
    let modification = step.modification
    if (step.remainingAmount !== undefined && modification?.type === 'preventUpToAmount') {
      const evaluated = Math.min(SHIELD_LIMIT, evaluateQuantity(ctx, step.remainingAmount))
      if (!Number.isSafeInteger(evaluated) || evaluated <= 0) return undefined
      modification = { ...modification, amount: evaluated }
    }
    if (step.modifyAmountBy !== undefined && modification?.type === 'modifyAmount') {
      const evaluated = Math.min(SHIELD_LIMIT, evaluateQuantity(ctx, step.modifyAmountBy))
      if (!Number.isSafeInteger(evaluated) || evaluated <= 0) return undefined
      modification = { ...modification, amount: evaluated }
    }
    const ability = { eventType: 'damage', ...(step.condition ? { condition: step.condition } : {}),
      modification }
    if (!validReplacementAbility(ability)) return 'The damage replacement is not supported.'
    const [stored] = toReplacementEffects([ability])
    const chosen = step.sourceFrom === undefined ? undefined : [ctx.bindings[step.sourceFrom]].flat()[0]
    if (step.sourceFrom !== undefined && !(chosen?.cardId ?? chosen?.value)) return undefined
    const chosenTarget = step.chosenTarget ? (ctx.stackObject.targets ?? [])[0] : null
    const to = step.toObject ? resolveObjects(ctx, step.toObject)[0]?.card.id
      : typeof chosenTarget?.cardId === 'string' ? resolveObjects(ctx, { card: chosenTarget.cardId })[0]?.card.id : undefined
    const by = step.byObject ? resolveObjects(ctx, step.byObject)[0]?.card.id : undefined
    if (step.toObject && !to || step.byObject && !by) return undefined
    const recipientSeatId = step.recipientPlayer ? resolvePlayers(ctx, step.recipientPlayer)[0]?.id
      : Number.isSafeInteger(chosenTarget?.seatId) ? resolvePlayers(ctx, { seat: chosenTarget.seatId })[0]?.id : undefined
    if (step.recipientPlayer && !Number.isSafeInteger(recipientSeatId)) return undefined
    if (step.chosenTarget && !to && !Number.isSafeInteger(recipientSeatId)) return undefined
    const rawColor = step.sourceColorFrom !== undefined ? ctx.bindings[step.sourceColorFrom] : undefined
    const chosenColor = typeof rawColor === 'string' ? rawColor : rawColor?.value
    if (step.sourceColorFrom !== undefined && typeof chosenColor !== 'string') return undefined
    if (typeof chosenColor === 'string') {
      stored.damageSourceFilter = { ...(stored.damageSourceFilter ?? {}), hasColor: chosenColor }
    }
    const savedTarget = step.saveTarget ? (ctx.stackObject.targets ?? [])[0] : null
    const duration = step.duration === 'forTheGame' ? 'permanent'
      : step.duration === 'untilYourNextTurn' ? 'untilControllerNextTurn' : 'untilEndOfTurn'
    getRuntimeArray(ctx.turnState, 'replacementEffects').push({
      ...stored,
      ...(step.once ? { remainingUses: 1 } : {}),
      ...(modification.type === 'preventUpToAmount' ? { remainingAmount: modification.amount } : {}),
      ...(chosen ? { damageSourceCardId: chosen.cardId ?? chosen.value } : {}),
      ...(to ? { targetCardId: to } : {}),
      ...(by ? { damageSourceCardId: by, boundCardId: by } : {}),
      ...(Number.isSafeInteger(recipientSeatId) ? { recipientSeatId, ...(step.recipientIncludePermanents ? { recipientIncludePermanents: true } : {}) } : {}),
      ...(typeof savedTarget?.cardId === 'string' ? { savedTargetCardId: savedTarget.cardId } : {}),
      ...(Number.isSafeInteger(savedTarget?.seatId) ? { savedTargetSeatId: savedTarget.seatId } : {}),
      ...(ctx.stackObject.cardSnapshot ? { sourceCardSnapshot: structuredClone(ctx.stackObject.cardSnapshot) } : {}),
      id: randomUUID(),
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      duration,
      ...(step.duration === 'untilYourNextTurn'
        ? { expiresForSeatId: ctx.stackObject.controllerSeatId, grantedAtTurnNumber: ctx.turnState.turnNumber }
        : {}),
      timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
    })
    ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    return undefined
  },
  describe: () => 'add a damage replacement',
})

// DR1: "<damage> that would be dealt this turn ... is dealt to <recipient>
// instead" (614.9 redirection; when the new recipient is gone, the damage
// stays where it was). Which damage: dealt to the permanents `to`, to the
// players `toPlayers`, to you and permanents you control
// (`toYouAndYourPermanents`), and/or dealt by the objects `by`; with
// `combatOnly`, combat damage only. Where it goes: the first object of
// `intoObjects`, the first player of `intoPlayers`, the ability's chosen
// target (`intoChosenTarget`, a permanent or a player: "any target"), the
// damage source's controller (`into: 'sourceController'`) or the source itself
// (`into: 'damageSource'`). How much: all of it this turn; with `once`, the
// next time damage would be dealt; with `amount`, the next N damage (the rest
// stays with the original recipient).
export const redirectDamage = defineOp({
  op: 'redirectDamage',
  fields: {
    to: optional(OBJECT_SET),
    toPlayers: optional(PLAYER_SET),
    toYouAndYourPermanents: optional(literal(true)),
    toYouAndYourCreatures: optional(literal(true)),
    toYourCreatures: optional(literal(true)),
    toOpponents: optional(literal(true)),
    by: optional(OBJECT_SET),
    byStackObject: optional(string({ maxLength: 64 })),
    sourceFrom: optional(BINDING_NAME),
    sourceFilter: optional(OBJECT_FILTER),
    sourceIsSpell: optional(literal(true)),
    combatOnly: optional(literal(true)),
    intoObjects: optional(OBJECT_SET),
    intoPlayers: optional(PLAYER_SET),
    intoChosenTarget: optional(literal(true)),
    into: optional(literal('sourceController', 'damageSource')),
    amount: optional(QUANTITY),
    once: optional(literal(true)),
    duration: optional(literal('untilEndOfTurn', 'untilYourNextTurn', 'forTheGame')),
  },
  execute(ctx, step) {
    const destinations = ['intoObjects', 'intoPlayers', 'intoChosenTarget', 'into'].filter((key) => step[key] !== undefined)
    if (destinations.length !== 1) return 'Redirect the damage to one recipient.'
    if (step.amount !== undefined && step.once) return 'Redirect the next damage or the next time, not both.'
    const chosen = step.intoChosenTarget ? (ctx.stackObject.targets ?? [])[0] : null
    const intoCard = step.intoObjects ? resolveObjects(ctx, step.intoObjects)[0]?.card.id
      : typeof chosen?.cardId === 'string' ? resolveObjects(ctx, { card: chosen.cardId })[0]?.card.id : undefined
    const intoSeat = step.intoPlayers ? resolvePlayers(ctx, step.intoPlayers)[0]?.id
      : Number.isSafeInteger(chosen?.seatId) ? resolvePlayers(ctx, { seat: chosen.seatId })[0]?.id : undefined
    const operation = step.into === 'sourceController' ? { type: 'redirectToSourceController' }
      : step.into === 'damageSource' ? { type: 'redirectToDamageSource' }
        : typeof intoCard === 'string' ? { type: 'redirectCard', cardId: intoCard }
          : Number.isSafeInteger(intoSeat) ? { type: 'redirectSeat', seatId: intoSeat } : null
    // The new recipient is gone: nothing is redirected.
    if (!operation) return undefined
    const amount = step.amount === undefined ? undefined : Math.min(SHIELD_LIMIT, evaluateQuantity(ctx, step.amount))
    if (amount !== undefined && (!Number.isSafeInteger(amount) || amount <= 0)) return undefined
    const chosenSource = step.sourceFrom === undefined ? undefined : [ctx.bindings[step.sourceFrom]].flat()[0]
    if (step.sourceFrom !== undefined && !(chosenSource?.cardId ?? chosenSource?.value)) return undefined
    const recipients = [
      ...(step.to ? resolveObjects(ctx, step.to).map(({ card }) => ({ targetCardId: card.id })) : []),
      ...(step.toPlayers ? resolvePlayers(ctx, step.toPlayers).map((seat) => ({ targetSeatId: seat.id })) : []),
      ...(step.toYouAndYourPermanents ? [{ damageRecipient: { players: 'you', permanents: { controller: 'you' } } }] : []),
      ...(step.toYouAndYourCreatures ? [{ damageRecipient: { players: 'you', permanents: { controller: 'you', types: ['Creature'] } } }] : []),
      ...(step.toYourCreatures ? [{ damageRecipient: { permanents: { controller: 'you', types: ['Creature'] } } }] : []),
      ...(step.toOpponents ? [{ damageRecipient: { players: 'opponents' } }] : []),
    ]
    const stackSpell = typeof step.byStackObject === 'string'
      ? (ctx.turnState.stack ?? []).find((item) => item.id === step.byStackObject)
      : null
    const stackSourceId = stackSpell?.sourceCardId ?? stackSpell?.cardSnapshot?.id
    const sources = step.by ? resolveObjects(ctx, step.by).map(({ card }) => ({ damageSourceCardId: card.id, boundCardId: card.id }))
      : typeof stackSourceId === 'string' ? [{ damageSourceCardId: stackSourceId }]
      : chosenSource ? [{ damageSourceCardId: chosenSource.cardId ?? chosenSource.value }] : []
    const namesRecipients = Boolean(step.to || step.toPlayers || step.toYouAndYourPermanents || step.toYouAndYourCreatures || step.toYourCreatures || step.toOpponents)
    const namesSources = Boolean(step.by || step.byStackObject || step.sourceFrom || step.sourceFilter || step.sourceIsSpell)
    if (!namesRecipients && !namesSources) return 'Say which damage is redirected.'
    // The permanents or players it would be dealt to are gone: nothing to redirect.
    if (namesRecipients && !recipients.length || (step.by || step.byStackObject || step.sourceFrom) && !sources.length) return undefined
    // B10: "this creature and/or you" with `once` collapses into one shared damageRecipientAnyOf matcher (Glarecaster).
    const collapsedRecipients = (step.once && recipients.length > 1 && recipients.every((r) => r.targetCardId || Number.isSafeInteger(r.targetSeatId)))
      ? [{ damageRecipientAnyOf: recipients }]
      : recipients
    const matches = (namesRecipients ? collapsedRecipients : [{}])
      .flatMap((recipient) => (sources.length ? sources : [{}]).map((source) => ({ ...recipient, ...source })))
    // A shared "next time" or "next N" over several recipients isn't supported.
    if ((amount !== undefined || step.once) && matches.length > 1) return 'Redirect the next damage of one recipient.'
    const sourceFilter = step.sourceFilter ? resolveFilterQuantities(ctx, step.sourceFilter) : undefined
    const duration = step.duration === 'forTheGame' ? 'permanent'
      : step.duration === 'untilYourNextTurn' ? 'untilControllerNextTurn' : 'untilEndOfTurn'
    for (const match of matches) {
      getRuntimeArray(ctx.turnState, 'replacementEffects').push({
        id: randomUUID(),
        sourceCardId: ctx.stackObject.sourceCardId,
        controllerSeatId: ctx.stackObject.controllerSeatId,
        ...match,
        ...(sourceFilter ? { damageSourceFilter: sourceFilter } : {}),
        ...(step.sourceIsSpell ? { condition: { sourceIsSpell: true } } : {}),
        ...(step.combatOnly ? { combatDamageOnly: true } : {}),
        eventType: 'damage',
        duration,
        ...(step.duration === 'untilYourNextTurn'
          ? { expiresForSeatId: ctx.stackObject.controllerSeatId, grantedAtTurnNumber: ctx.turnState.turnNumber }
          : {}),
        ...(amount !== undefined ? { remainingAmount: amount } : {}),
        ...(step.once ? { remainingUses: 1 } : {}),
        operation: structuredClone(operation),
        timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    }
    return undefined
  },
  describe: () => 'redirect damage',
})

// PV1: "Prevent all [combat] damage that would be dealt [to <permanents or
// players>] [by <objects>] this turn", for damage from `sources` only
// (creatures, colorless sources, other than an object, controlled by a
// player); with `once`, the next time such damage would be dealt. `then`:
// "you gain life equal to the damage prevented this way", or "put that many
// +1/+1 counters on it" (the permanent the damage would be dealt to). The
// effect ends with the turn; one about a permanent also ends when it leaves.
export const preventDamageThisTurn = defineOp({
  op: 'preventDamageThisTurn',
  fields: {
    to: optional(OBJECT_SET),
    toPlayers: optional(PLAYER_SET),
    toYouAndYourCreatures: optional(literal(true)),
    by: optional(OBJECT_SET),
    sources: optional(object({
      creatures: optional(literal(true)),
      colorless: optional(literal(true)),
      otherThan: optional(OBJECT_SET),
      controlledBy: optional(PLAYER_SET),
      where: optional(OBJECT_FILTER),
    })),
    excludeSources: optional(OBJECT_FILTER),
    combatOnly: optional(literal(true)),
    once: optional(literal(true)),
    then: optional(literal('gainLife', 'counters')),
    duration: optional(literal('untilEndOfTurn', 'untilYourNextTurn', 'forTheGame')),
  },
  execute(ctx, step) {
    if (!step.to && !step.toPlayers && !step.toYouAndYourCreatures && !step.by && !step.sources && !step.excludeSources && !step.combatOnly) return 'Say which damage is prevented.'
    if (step.then === 'counters' && !step.to) return 'Counters go on the permanent the damage would be dealt to.'
    const recipients = [
      ...(step.to ? resolveObjects(ctx, step.to).map(({ card }) => ({ targetCardId: card.id })) : []),
      ...(step.toPlayers ? resolvePlayers(ctx, step.toPlayers).map((seat) => ({ targetSeatId: seat.id })) : []),
      ...(step.toYouAndYourCreatures ? [{ damageRecipient: { players: 'you', permanents: { controller: 'you', types: ['Creature'] } } }] : []),
    ]
    const dealers = step.by ? resolveObjects(ctx, step.by).map(({ card }) => ({ damageSourceCardId: card.id, boundCardId: card.id })) : []
    // The permanents, players or objects it is about are gone: nothing to prevent.
    if ((step.to || step.toPlayers || step.toYouAndYourCreatures) && !recipients.length || step.by && !dealers.length) return undefined
    const sources = step.sources ?? {}
    const otherThan = sources.otherThan ? resolveObjects(ctx, sources.otherThan)[0]?.card.id : undefined
    const controller = sources.controlledBy ? resolvePlayers(ctx, sources.controlledBy)[0]?.id : undefined
    if (sources.controlledBy && !Number.isSafeInteger(controller)) return undefined
    const filter = {
      ...(sources.where ? resolveFilterQuantities(ctx, sources.where) : {}),
      ...(sources.creatures ? { types: ['Creature'] } : {}),
      ...(sources.colorless ? { colorless: true } : {}),
      ...(typeof otherThan === 'string' ? { excludeCard: otherThan } : {}),
      ...(Number.isSafeInteger(controller) ? { controller: { seat: controller } } : {}),
    }
    const excludeFilter = step.excludeSources ? resolveFilterQuantities(ctx, step.excludeSources) : undefined
    const matches = (recipients.length ? recipients : [{}])
      .flatMap((recipient) => (dealers.length ? dealers : [{}]).map((dealer) => ({ ...recipient, ...dealer })))
    if (step.once && matches.length > 1) return 'Prevent the next damage of one permanent or player.'
    const operation = step.then === 'gainLife' ? { type: 'preventAndGainLife', seatId: ctx.stackObject.controllerSeatId }
      : step.then === 'counters' ? { type: 'preventAndPutCounters' } : { type: 'prevent' }
    for (const match of matches) {
      getRuntimeArray(ctx.turnState, 'replacementEffects').push({
        id: randomUUID(),
        sourceCardId: ctx.stackObject.sourceCardId,
        controllerSeatId: ctx.stackObject.controllerSeatId,
        ...match,
        ...(Object.keys(filter).length ? { damageSourceFilter: filter } : {}),
        ...(excludeFilter ? { excludeDamageSourceFilter: excludeFilter } : {}),
        ...(step.combatOnly ? { combatDamageOnly: true } : {}),
        eventType: 'damage',
        duration: step.duration === 'untilYourNextTurn' ? 'untilControllerNextTurn' : 'untilEndOfTurn',
        ...(step.duration === 'untilYourNextTurn'
          ? { expiresForSeatId: ctx.stackObject.controllerSeatId, grantedAtTurnNumber: ctx.turnState.turnNumber }
          : {}),
        ...(step.once ? { remainingUses: 1 } : {}),
        operation,
        timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      })
      ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    }
    return undefined
  },
  describe: () => 'prevent damage this turn',
})
