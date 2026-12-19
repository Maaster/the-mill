// Comprehensive Rules domain effect operations: tokens-creation.

import { cardHasRule } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import {
  canAuraEnchantCreature,
  createCardCopyTokenForRules,
  findAvailableBattlefieldPosition,
  putPermanentCardOntoBattlefield,
} from '../../../rules-permanents.mjs'
import { clearCardAttachments, countBattlefieldExit, getRuntimeArray } from '../../../rules-state.mjs'
import { putCardsIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { adjustPermanentCounter } from '../../../rules-state/rules-counters.mjs'
import { createTokensForRules } from '../../../rules-state/rules-tokens.mjs'
import { shuffleCards } from '../../../table/library-actions.mjs'
import { triggeredAbility } from '../../ability-builders.mjs'
import { countDistinctKeywordsAmongControlledCreatures, ODRIC_KEYWORDS } from '../../domains/combat-statics.mjs'
import { applyCounterPutMultiplier, isOffBattlefieldInsectCreature } from '../../domains/tokens-and-counters.mjs'
import { matchesObject, OBJECT_FILTER } from '../../filters.mjs'
import { replaceTarget } from '../../new-targets.mjs'
import { cardTypeLineInZone } from '../../object-characteristics.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, liveSourceEntry, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { arrayOf, boolean, integer, json, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { attackTargetOptions, COMBAT_STEPS, recordChosenAttack } from '../tokens.mjs'
import {
  adaptP64fDecision,
  defineAdaptedOp,
  isCreatureCard,
  isLostCheck,
  normalizeP64fAnswer,
  opponentsInTurnOrder,
  readBoundCardIds,
  seatsInTurnOrder,
  slotCardId,
  slotVal,
} from './op-context-helpers.mjs'
import { applyTreasureConversionEffects } from './op-continuous-helpers.mjs'
import {
  applyExtraExceptionsToToken,
  findCardAnywhere,
  lookupCardAcrossZones,
  putOntoBattlefieldClean,
} from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

const BLOOD_TOKEN = {
  name: 'Blood',
  typeLine: 'Token Artifact — Blood',
  colors: [],
  keywords: [],
  oracleText: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.',
}

function linkTokenToSourceCard(ctx, token) {
  const sourceId = ctx.stackObject?.sourceCardId
  if (!token || typeof sourceId !== 'string') return
  const live = findBattlefieldCard(ctx.seats, sourceId)?.card
  const snap = ctx.stackObject?.cardSnapshot
  const exits = (snap?.id === sourceId ? snap.battlefieldExits : live?.battlefieldExits) ?? 0
  token.createdWithSource = { cardId: sourceId, exits }
}

// #20 Averna, the Chaos Bloom: Put a land from among cascade exiled cards onto the battlefield tapped.
export const avernaCascadeLandChoice = defineOp({
  op: 'avernaCascadeLandChoice',
  decides: true,
  fields: {},
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const pending = seat.pendingCascade
    const exiled = pending?.exiledCards ?? []
    const lands = exiled.filter((c) => /\bLand\b/i.test(cardTypeLineInZone(c)))
    if (!resume.state) {
      if (lands.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: 'Averna, the Chaos Bloom: you may put a land card from among the exiled cards onto the battlefield tapped.',
          options: [
            ...lands.map((c) => ({ value: c.id, label: String(c.name ?? 'Land').slice(0, 200) })),
            { value: 'none', label: 'Don\'t put a land onto the battlefield' },
          ],
        },
        state: { asked: true },
      }
    }
    if (resume.answer?.value && resume.answer.value !== 'none') {
      const idx = exiled.findIndex((c) => c.id === resume.answer.value)
      if (idx >= 0) {
        const [land] = exiled.splice(idx, 1)
        putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, land, ctx.events, 'exile')
        const entered = findBattlefieldCard(ctx.seats, land.id)?.card
        if (entered) entered.rotation = 90
      }
    }
    if (pending?.avernaOnly === true) {
      shuffleCards(exiled)
      seat.mainDeck.unshift(...exiled)
      seat.deckCount = seat.mainDeck.length
      seat.pendingCascade = null
    }
    return undefined
  },
  describe: () => 'put a land from cascade exiled cards onto the battlefield tapped',
})

export const becomeTreasureArtifact = defineOp({
  op: 'becomeTreasureArtifact',
  fields: {
    objects: optional(OBJECT_SET),
    targetCardIds: optional(arrayOf(string({ maxLength: 64 }), { min: 0, max: 100 })),
    duration: literal('permanent', 'whileSourceOnBattlefield'),
    loseAllAbilities: optional(boolean()),
  },
  execute(ctx, step) {
    if (step.duration === 'whileSourceOnBattlefield' && !findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)) {
      return undefined
    }
    const cards = []
    if (step.objects) {
      for (const { card } of resolveObjects(ctx, step.objects)) cards.push(card)
    }
    for (const id of step.targetCardIds ?? []) {
      const found = findBattlefieldCard(ctx.seats, id)
      if (found && !cards.some((c) => c.id === found.card.id)) cards.push(found.card)
    }
    for (const card of cards) {
      applyTreasureConversionEffects(ctx, card, step.duration, step.loseAllAbilities === true)
    }
    return undefined
  },
  describe: () => 'become Treasure artifacts with mana ability',
})

// ---------------------------------------------------------------------------
// 2. Create an Aura token attached to a target permanent with inline triggers
//    (Scriv, the Obligator — Contract Aura token)
// ---------------------------------------------------------------------------
export const createAttachedAuraToken = defineOp({
  op: 'createAttachedAuraToken',
  fields: {
    token: json({ maxLength: 4000 }),
    attachTo: OBJECT_SET,
    addTriggers: optional(arrayOf(json({ maxLength: 8000 }), { min: 1, max: 4 })),
    enchant: optional(literal('creature', 'permanent', 'land', 'artifact')),
  },
  execute(ctx, step) {
    const [host] = resolveObjects(ctx, step.attachTo)
    if (!host) return undefined
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const eventsBefore = ctx.events.length
    const { name, ...characteristics } = step.token
    const err = createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
      type: 'createTokens',
      tokenName: name,
      tokenDefinition: structuredClone(characteristics),
      targetSeatId: controller.id,
    }, ctx.events, () => ({ baseCount: 1, count: 1 }))
    if (err) return err
    const added = Array.isArray(step.addTriggers)
      ? step.addTriggers.filter((a) => a?.kind === 'triggered').flatMap((a) => triggeredAbility(a))
      : []
    for (const ev of ctx.events.slice(eventsBefore)) {
      if (ev.type !== 'token-created' || typeof ev.cardId !== 'string') continue
      const created = findBattlefieldCard(ctx.seats, ev.cardId)?.card
      if (!created) continue
      created.attachedToCardId = host.card.id
      if (step.enchant) created.enchantTargetKind = step.enchant
      if (added.length > 0) {
        created.copiedTriggeredAbilities = [...(created.copiedTriggeredAbilities ?? []), ...structuredClone(added)]
      }
      ctx.events.push({
        type: 'permanent-became-attached',
        cardId: created.id,
        attachedCreatureCardId: host.card.id,
        seatId: controller.id,
      })
    }
    return undefined
  },
  describe: () => 'create an Aura token attached to a target permanent',
})

export const createCopyTokenFromCard = defineOp({
  op: 'createCopyTokenFromCard',
  decides: true,
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    fromSource: optional(boolean()),
    onlyIfCreature: optional(boolean()),
    for: optional(PLAYER_REF),
    amount: optional(QUANTITY),
    tapped: optional(boolean()),
    attacking: optional(boolean()),
    notLegendary: optional(boolean()),
    addCardTypes: optional(arrayOf(string({ maxLength: 32 }), { maxLength: 4 })),
    addSubtypes: optional(arrayOf(string({ maxLength: 32 }), { maxLength: 4 })),
    addKeywords: optional(arrayOf(string({ maxLength: 40 }), { maxLength: 8 })),
    setPower: optional(integer({ min: 0, max: 99 })),
    setToughness: optional(integer({ min: 0, max: 99 })),
    selfEquipCostReduction: optional(integer({ min: 1, max: 10 })),
    linkToSource: optional(boolean()),
    exileAtEndOfCombat: optional(boolean()),
    exileAtNextEndStep: optional(boolean()),
    sacrificeAtNextUpkeep: optional(boolean()),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step, resume = {}) {
    const recipient = resolvePlayer(ctx, step.for ?? 'you')
    if (!recipient) return undefined

    // Resume Aura attachment choice (CR 303.4f, Yenna).
    if (resume.state?.stage === 'chooseAuraHost') {
      const chosenId = resume.answer?.cardIds?.[0] ?? resume.answer?.value
      const token = findBattlefieldCard(ctx.seats, resume.state.tokenId)?.card
      if (token && typeof chosenId === 'string') {
        token.attachedToCardId = chosenId
        ctx.events.push({ type: 'aura-attached', cardId: token.id, seatId: recipient.id, targetCardId: chosenId })
      }
      if (step.bind) ctx.bindings[step.bind] = resume.state.createdBindings ?? []
      return undefined
    }

    // Resume attacking target choice.
    if (resume.state?.stage === 'chooseAttackTarget') {
      const { tokenIds, idx, createdBindings } = resume.state
      if (resume.answer?.value) {
        recordChosenAttack(ctx, tokenIds[idx], resume.answer.value)
      }
      const nextIdx = idx + 1
      if (nextIdx < tokenIds.length) {
        const opts = attackTargetOptions(ctx, recipient.id)
        if (opts.length === 1) {
          for (let i = nextIdx; i < tokenIds.length; i += 1) recordChosenAttack(ctx, tokenIds[i], opts[0].value)
        } else if (opts.length > 1) {
          return {
            decision: {
              type: 'chooseOption',
              chooserSeatId: recipient.id,
              prompt: 'Choose a player, planeswalker, or battle for the attacking token copy to attack.',
              options: opts,
            },
            state: { stage: 'chooseAttackTarget', tokenIds, idx: nextIdx, createdBindings },
          }
        }
      }
      if (step.bind) ctx.bindings[step.bind] = createdBindings
      return undefined
    }

    const bound = step.cardFrom ? ctx.bindings?.[step.cardFrom] : null
    const first = Array.isArray(bound) ? bound[0] : bound
    const cardId = step.fromSource === true
      ? ctx.stackObject?.sourceCardId
      : (step.card ?? (typeof first === 'string' ? first : first?.cardId ?? first?.value))
    const template = findCardAnywhere(ctx, cardId)
      ?? (step.fromSource === true ? ctx.stackObject?.cardSnapshot : null)
    if (!template) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }
    if (step.onlyIfCreature === true && !/\bCreature\b/i.test(String(template.type_line ?? '').split('//', 1)[0])) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }

    const count = step.amount !== undefined ? Math.max(0, Math.min(50, evaluateQuantity(ctx, step.amount))) : 1
    if (count === 0) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }

    // Check if Aura token has any legal object to enchant before creating (CR 303.4g).
    const isAura = /\bAura\b/i.test(String(template.type_line ?? '').split('//', 1)[0])
    const legalAuraHosts = isAura
      ? ctx.seats.flatMap((s) => (s.battlefieldCards ?? [])
        .filter((perm) => canAuraEnchantCreature(template, { card: perm, seat: s }, recipient.id, ctx.seats, ctx.turnState))
        .map((perm) => ({ id: perm.id, name: perm.name, seatId: s.id })))
      : []
    if (isAura && legalAuraHosts.length === 0) {
      if (step.bind) ctx.bindings[step.bind] = []
      return undefined
    }

    const createdTokens = []
    for (let i = 0; i < count; i += 1) {
      const newToken = createCardCopyTokenForRules(ctx.seats, ctx.turnState, recipient, template, {}, ctx.events)
      if (!newToken || typeof newToken === 'string') continue
      applyExtraExceptionsToToken(newToken, step)
      if (step.tapped === true) newToken.rotation = 90
      if (step.linkToSource === true) linkTokenToSourceCard(ctx, newToken)
      createdTokens.push(newToken)
    }

    const createdBindings = createdTokens.map((t) => ({ cardId: t.id, seatId: recipient.id }))
    if (step.bind) ctx.bindings[step.bind] = createdBindings

    // Schedule delayed triggers for exile/sacrifice.
    const delayed = getRuntimeArray(ctx.turnState, 'delayedTriggers')
    for (const token of createdTokens) {
      if (step.exileAtEndOfCombat === true) {
        delayed.push({
          id: randomUUID(),
          controllerSeatId: recipient.id,
          sourceCardId: ctx.stackObject.sourceCardId,
          sourceName: ctx.stackObject.cardSnapshot?.name ?? token.name,
          label: `Exile ${token.name} at end of combat.`,
          when: { events: ['end-of-combat'] },
          createdTurnNumber: ctx.turnState.turnNumber,
          program: [{ op: 'exilePermanent', objects: { card: token.id } }],
          bindings: {},
        })
      }
      if (step.exileAtNextEndStep === true) {
        delayed.push({
          id: randomUUID(),
          controllerSeatId: recipient.id,
          sourceCardId: ctx.stackObject.sourceCardId,
          sourceName: ctx.stackObject.cardSnapshot?.name ?? token.name,
          label: `Exile ${token.name} at the beginning of the next end step.`,
          when: { events: ['turn-end-step-begins'] },
          createdTurnNumber: ctx.turnState.turnNumber,
          program: [{ op: 'exilePermanent', objects: { card: token.id } }],
          bindings: {},
        })
      }
      if (step.sacrificeAtNextUpkeep === true) {
        delayed.push({
          id: randomUUID(),
          controllerSeatId: recipient.id,
          sourceCardId: ctx.stackObject.sourceCardId,
          sourceName: ctx.stackObject.cardSnapshot?.name ?? token.name,
          label: `Sacrifice ${token.name} at the beginning of the next upkeep.`,
          when: { events: ['turn-upkeep-begins'] },
          createdTurnNumber: ctx.turnState.turnNumber,
          program: [{ op: 'sacrifice', objects: { card: token.id } }],
          bindings: {},
        })
      }
    }

    // Handle Aura host choice (CR 303.4f).
    if (isAura && createdTokens.length > 0) {
      if (legalAuraHosts.length === 1) {
        createdTokens[0].attachedToCardId = legalAuraHosts[0].id
        ctx.events.push({ type: 'aura-attached', cardId: createdTokens[0].id, seatId: recipient.id, targetCardId: legalAuraHosts[0].id })
      } else {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: recipient.id,
            prompt: `Choose a permanent for the ${createdTokens[0].name} Aura token to enchant.`,
            min: 1,
            max: 1,
            options: legalAuraHosts,
          },
          state: { stage: 'chooseAuraHost', tokenId: createdTokens[0].id, createdBindings },
        }
      }
    }

    // Handle tapped and attacking choice.
    if (step.attacking === true && COMBAT_STEPS.has(ctx.turnState.step) && createdTokens.length > 0) {
      const opts = attackTargetOptions(ctx, recipient.id)
      const tokenIds = createdTokens.map((t) => t.id)
      if (opts.length === 1) {
        for (const tid of tokenIds) recordChosenAttack(ctx, tid, opts[0].value)
      } else if (opts.length > 1) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: recipient.id,
            prompt: 'Choose a player, planeswalker, or battle for the attacking token copy to attack.',
            options: opts,
          },
          state: { stage: 'chooseAttackTarget', tokenIds, idx: 0, createdBindings },
        }
      }
    }
    return undefined
  },
  describe: () => 'create token copy of a card with exceptions',
})

// ---------------------------------------------------------------------------
// 1. createTokenAndMillRepeat (Grist, the Hunger Tide +1)
// ---------------------------------------------------------------------------
export const createTokenAndMillRepeat = defineOp({
  op: 'createTokenAndMillRepeat',
  fields: {
    token: json({ maxLength: 4000 }),
    repeatIf: OBJECT_FILTER,
    counterType: string({ maxLength: 40 }),
    maxIterations: optional(integer({ min: 1, max: 200 })),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const maxIter = step.maxIterations ?? 200
    for (let iter = 0; iter < maxIter; iter += 1) {
      const err = createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        type: 'createTokens',
        count: 1,
        tokenName: step.token.name,
        tokenDefinition: structuredClone(step.token),
      }, ctx.events, () => ({ baseCount: 1, count: 1 }))
      if (typeof err === 'string') break
      // Mill 1 card from controller's library.
      controller.mainDeck ??= []
      if (controller.mainDeck.length === 0) break
      const milled = controller.mainDeck.pop()
      controller.deckCount = controller.mainDeck.length
      const owner = ctx.seats.find((s) => s.id === (milled.ownerSeatId ?? controller.id)) ?? controller
      putCardsIntoGraveyard(owner, [milled], {
        from: 'library',
        seats: ctx.seats,
        turnState: ctx.turnState,
        cause: 'mill',
      })
      ctx.events.push({
        type: 'cards-milled',
        seatId: controller.id,
        cardIds: [milled.id],
        amount: 1,
      })
      // Check if milled card matches repeatIf (including off-battlefield Insect CDA like another Grist).
      const matches = matchesObject(ctx, milled, owner, step.repeatIf)
        || (step.repeatIf?.subtype === 'Insect' && isOffBattlefieldInsectCreature(milled, cardHasRule))
      if (!matches) break
      const liveSource = liveSourceEntry(ctx)
      if (liveSource) {
        const amount = applyCounterPutMultiplier(ctx.seats, ctx.turnState, controller.id, 1, cardHasRule, isLostCheck)
        if (amount > 0) {
          adjustPermanentCounter(liveSource.card, step.counterType, amount)
          ctx.events.push({
            type: 'counter-added',
            cardId: liveSource.card.id,
            seatId: liveSource.seat.id,
            counterType: step.counterType,
            amount,
          })
        }
      }
    }
    return undefined
  },
  describe: () => 'create token, mill a card, and repeat if it matches',
})

// ---------------------------------------------------------------------------
// 1. Mistcaller (#12): exile non-cast nontoken creatures entering this turn
// ---------------------------------------------------------------------------
export const exileNonCastNontokenCreaturesThisTurn = defineAdaptedOp({
  op: 'exileNonCastNontokenCreaturesThisTurn',
  fields: {},
  execute(ctx) {
    addPlayerEffect(ctx.turnState, {
      kind: 'exileNonCastNontokenCreatures',
      seatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId,
      createdTurnNumber: ctx.turnState.turnNumber,
    })
    return undefined
  },
  describe: () => 'exile non-cast nontoken creatures entering this turn',
})

// ---------------------------------------------------------------------------
// 15. exileOtherTokensCreatedWithSource (Faerie Artisans)
// ---------------------------------------------------------------------------
export const exileOtherTokensCreatedWithSource = defineOp({
  op: 'exileOtherTokensCreatedWithSource',
  fields: {
    exceptFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const sourceId = ctx.stackObject.sourceCardId
    const snap = ctx.stackObject.cardSnapshot
    const live = findBattlefieldCard(ctx.seats, sourceId)?.card
    const sourceExits = (snap?.id === sourceId ? snap.battlefieldExits : live?.battlefieldExits) ?? 0
    const bound = ctx.bindings?.[step.exceptFrom]
    const keepIds = new Set((Array.isArray(bound) ? bound : bound ? [bound] : []).map((e) => e?.cardId).filter(Boolean))
    for (const seat of ctx.seats) {
      const toExile = (seat.battlefieldCards ?? []).filter((c) =>
        c.createdWithSource?.cardId === sourceId
        && (c.createdWithSource?.exits ?? 0) === sourceExits
        && !keepIds.has(c.id))
      for (const token of toExile) {
        const idx = seat.battlefieldCards.indexOf(token)
        if (idx < 0) continue
        clearCardAttachments(ctx.seats, token.id)
        countBattlefieldExit(token)
        seat.battlefieldCards.splice(idx, 1)
        seat.battlefieldCount = seat.battlefieldCards.length
        ctx.events.push({ type: 'permanent-exiled', cardId: token.id, seatId: seat.id, cardName: token.name, isToken: true })
      }
    }
    return undefined
  },
  describe: () => 'exile all other tokens created with this source',
})

// ---------------------------------------------------------------------------
// 29. Lightning Storm damage: deals 3 + chargeCounters on stack spell to any target
// ---------------------------------------------------------------------------
export const lightningStormDamage = defineOp({
  op: 'lightningStormDamage',
  fields: {},
  execute(ctx) {
    const amount = 3 + (Number.isSafeInteger(ctx.stackObject?.chargeCounters) ? ctx.stackObject.chargeCounters : 0)
    const firstTarget = ctx.stackObject?.targets?.[0]
    const rawCardId = ctx.stackObject?.targetCardId ?? ctx.legacyInstruction?.targetCardId ?? firstTarget?.cardId
    const targetCardId = typeof rawCardId === 'string' && rawCardId !== 'targetCard' ? rawCardId : undefined
    const rawSeatId = ctx.stackObject?.targetSeatId ?? ctx.legacyInstruction?.targetSeatId ?? firstTarget?.seatId
    const targetSeatId = Number.isSafeInteger(rawSeatId) ? rawSeatId : undefined
    if (typeof targetCardId === 'string') {
      return { branch: [{ op: 'dealDamage', targetCardId, amount }] }
    } else if (Number.isSafeInteger(targetSeatId)) {
      return { branch: [{ op: 'dealDamage', targetSeatId, amount }] }
    }
    return undefined
  },
  describe: () => 'deal 3 plus charge counters on Lightning Storm damage to its target',
})

// ---------------------------------------------------------------------------
// 24. Lightning Storm: add 2 charge counters to Lightning Storm on stack and
//     optionally change its target.
// ---------------------------------------------------------------------------
export const lightningStormRetarget = defineOp({
  op: 'lightningStormRetarget',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const stormId = ctx.stackObject?.sourceStackObjectId ?? ctx.stackObject?.sourceCardId
    const storm = (ctx.turnState?.stack ?? []).find((s) => s.kind === 'spell' && (s.id === stormId || s.sourceCardId === stormId || s.cardSnapshot?.id === stormId))
    if (!storm) return undefined
    if (!resume.state) {
      storm.chargeCounters = (Number.isSafeInteger(storm.chargeCounters) ? storm.chargeCounters : 0) + 2
      if (storm.cardSnapshot) storm.cardSnapshot.chargeCounters = storm.chargeCounters
      const options = [{ value: '__keep__', label: 'Keep current target' }]
      for (const s of ctx.seats) {
        if (!s.isEliminated) options.push({ value: `seat:${s.id}`, label: `Player ${s.id}` })
        for (const p of s.battlefieldCards ?? []) {
          const chars = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          if (isCreature(p, chars) || /\b(?:Planeswalker|Battle)\b/i.test(chars.typeLine ?? p.type_line ?? '')) {
            options.push({ value: `card:${p.id}`, label: p.name })
          }
        }
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: ctx.stackObject.controllerSeatId,
          prompt: 'Lightning Storm: choose a new target, or keep the current target.',
          options,
        },
        state: { stormStackId: storm.id },
      }
    }
    const answer = resume.answer?.value
    if (typeof answer !== 'string' || answer === '__keep__') return undefined
    const liveStorm = (ctx.turnState?.stack ?? []).find((s) => s.id === resume.state.stormStackId)
    if (!liveStorm) return undefined
    if (answer.startsWith('card:')) {
      const newCardId = answer.slice(5)
      if (Array.isArray(liveStorm.targets) && liveStorm.targets.length > 0) {
        const old = liveStorm.targets[0]
        const { seatId: _s, ...rest } = old
        replaceTarget(ctx.seats, liveStorm, 0, { ...rest, cardId: newCardId })
      }
      liveStorm.targetCardId = newCardId
      delete liveStorm.targetSeatId
      for (const inst of liveStorm.instructions ?? []) {
        if (inst.targetCardId !== undefined || inst.targetSeatId !== undefined) {
          inst.targetCardId = newCardId
          delete inst.targetSeatId
        }
      }
    } else if (answer.startsWith('seat:')) {
      const newSeatId = Number(answer.slice(5))
      if (Array.isArray(liveStorm.targets) && liveStorm.targets.length > 0) {
        const old = liveStorm.targets[0]
        const { cardId: _c, ...rest } = old
        replaceTarget(ctx.seats, liveStorm, 0, { ...rest, seatId: newSeatId })
      }
      liveStorm.targetSeatId = newSeatId
      delete liveStorm.targetCardId
      for (const inst of liveStorm.instructions ?? []) {
        if (inst.targetCardId !== undefined || inst.targetSeatId !== undefined) {
          inst.targetSeatId = newSeatId
          delete inst.targetCardId
        }
      }
    }
    return undefined
  },
  describe: () => 'add two charge counters to Lightning Storm and optionally change its target',
})

// ---------------------------------------------------------------------------
// 29. Lucy MacLean (#77): Have target player create a token copy of bound token; draw if opponent created it.
// ---------------------------------------------------------------------------
const p64aLucyMacLeanCopyToken = defineOp({
  op: 'p64aLucyMacLeanCopyToken',
  fields: {
    tokenFrom: BINDING_NAME,
    player: PLAYER_REF,
  },
  execute(ctx, step) {
    const targetSeat = resolvePlayer(ctx, step.player)
    const tokenId = readBoundCardIds(ctx, step.tokenFrom)[0]
    const live = typeof tokenId === 'string' ? findBattlefieldCard(ctx.seats, tokenId) : null
    const lki = !live && typeof tokenId === 'string'
      ? (ctx.turnState.lastKnownInformation ?? []).findLast((e) => e.cardId === tokenId)?.card : null
    const sourceCard = live?.card ?? lki
    if (!targetSeat || !sourceCard) return undefined
    const copy = createCardCopyTokenForRules(ctx.seats, ctx.turnState, targetSeat, sourceCard, {}, ctx.events)
    if (copy && targetSeat.id !== ctx.stackObject.controllerSeatId) {
      const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
      if (controller && Array.isArray(controller.mainDeck) && controller.mainDeck.length > 0) {
        const drawn = controller.mainDeck.pop()
        controller.libraryCount = controller.mainDeck.length
        controller.handCards ??= []
        controller.handCards.push(drawn)
        controller.handCount = controller.handCards.length
        ctx.events.push({ type: 'card-drawn', seatId: controller.id, cardId: drawn.id, cardName: drawn.name })
      }
    }
    return undefined
  },
})

const p64dMobilizeX = defineOp({
  op: 'p64dMobilizeX',
  fields: { defenderBinding: optional(BINDING_NAME) },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const count = (controller.graveyardCards ?? []).filter((c) => /\bCreature\b/i.test(c.card_faces?.[0]?.type_line ?? c.type_line ?? '')).length
    if (count <= 0) return undefined
    const defBound = step.defenderBinding ? ctx.bindings[step.defenderBinding] : null
    const defenderSeatId = (Array.isArray(defBound) ? defBound[0] : defBound)?.seatId
      ?? (ctx.turnState?.attackers ?? []).find((a) => a.cardId === ctx.stackObject.sourceCardId)?.defenderSeatId
      ?? opponentsInTurnOrder(ctx, controller.id)[0]?.id
    if (!Number.isSafeInteger(defenderSeatId) || defenderSeatId === controller.id) return undefined
    ctx.turnState.attackers ??= []
    for (let i = 0; i < count; i += 1) {
      const pos = findAvailableBattlefieldPosition(controller)
      const token = {
        id: randomUUID(),
        ownerSeatId: controller.id,
        name: 'Warrior',
        type_line: 'Token Creature — Warrior',
        scryfall_uri: 'https://scryfall.com/search?q=t%3Awarrior+t%3Atoken',
        imageUrl: '/card-back.webp',
        power: '1',
        toughness: '1',
        colors: ['R'],
        keywords: [],
        isToken: true,
        isRenowned: false,
        isMonstrous: false,
        rotation: 90,
        x: pos.x,
        y: pos.y,
        enteredTurnNumber: ctx.turnState.turnNumber,
        mobilizeToken: true,
        mobilizeSacrificeTurnNumber: ctx.turnState.turnNumber,
      }
      controller.battlefieldCards.push(token)
      ctx.turnState.attackers.push({ cardId: token.id, defenderSeatId })
      ctx.events.push(
        { type: 'permanent-entered', cardId: token.id, seatId: controller.id, cardName: token.name, scryfallUri: token.scryfall_uri, isToken: true },
        { type: 'token-created', seatId: controller.id, cardId: token.id, cardName: token.name },
      )
    }
    return undefined
  },
  describe: () => 'create X tapped and attacking 1/1 red Warrior tokens equal to creature cards in your graveyard',
})

// ---------------------------------------------------------------------------
// 13. Odric, Blood-Cursed (#35): Create X Blood tokens for distinct listed keywords
//     among creatures you control.
// ---------------------------------------------------------------------------
const p64dOdricBloodTokens = defineOp({
  op: 'p64dOdricBloodTokens',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const count = countDistinctKeywordsAmongControlledCreatures(
      ctx.seats, ctx.turnState, controller.id, ODRIC_KEYWORDS, deriveCardCharacteristics,
    )
    if (count > 0) {
      createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        tokenName: 'Blood',
        tokenDefinition: BLOOD_TOKEN,
        count,
        targetSeatId: controller.id,
      }, ctx.events, () => ({ baseCount: count, count }))
    }
    return undefined
  },
  describe: () => 'create Blood tokens equal to distinct listed keywords among creatures you control',
})

const p64eCreateArtifactOnlyCopyTokenFromExile = defineOp({
  op: 'p64eCreateArtifactOnlyCopyTokenFromExile',
  decides: true,
  fields: { exiledIds: optional(arrayOf(string({ maxLength: 64 }), { min: 0, max: 200 })) },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const idSet = new Set(Array.isArray(step.exiledIds) ? step.exiledIds : [])
    const candidates = ctx.seats.flatMap((s) => (s.exileCards ?? []).filter((c) => idSet.has(c.id) && isCreatureCard(c)))
    if (!resume?.state) {
      if (candidates.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: controller.id,
          prompt: 'Espers to Magicite: choose up to one creature card exiled this way to create an artifact token copy of it.',
          min: 0,
          max: 1,
          options: candidates.map((c) => ({ id: c.id, name: String(c.name ?? 'Card').slice(0, 200), seatId: c.ownerSeatId ?? controller.id })),
        },
        state: { asked: true },
      }
    }
    const targetCardId = resume.answer?.cardIds?.[0] ?? resume.answer?.selectedValues?.[0] ?? slotCardId(ctx)
    if (typeof targetCardId !== 'string') return undefined
    const exiledCard = ctx.seats.flatMap((s) => s.exileCards ?? []).find((c) => c.id === targetCardId)
    if (!exiledCard) return undefined
    const tokenCard = {
      ...structuredClone(exiledCard),
      id: randomUUID(),
      isToken: true,
      ownerSeatId: controller.id,
      type_line: 'Artifact',
      power: undefined,
      toughness: undefined,
    }
    putOntoBattlefieldClean(ctx, tokenCard, controller)
    return undefined
  },
  describe: () => 'create artifact-only token copy of exiled creature card',
})

// ---------------------------------------------------------------------------
// 37. Codie, Vociferous Codex (#61): exile until instant/sorcery with lesser MV, free cast UEOT, rest bottom random
// ---------------------------------------------------------------------------
const p64fCodieCascade = defineAdaptedOp({
  op: 'p64fCodieCascade',
  fields: {
    castSpell: BINDING_NAME,
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const rawSpell = ctx.bindings?.[step.castSpell]
    const first = Array.isArray(rawSpell) ? rawSpell[0] : rawSpell
    const stackSpell = typeof first?.stackObjectId === 'string'
      ? (ctx.turnState.stack ?? []).find((s) => s.id === first.stackObjectId)
      : null
    const castMv = Number.isSafeInteger(stackSpell?.cardSnapshot?.cmc)
      ? stackSpell.cardSnapshot.cmc
      : Number.isSafeInteger(first?.value) ? first.value : 0

    const deck = controller.mainDeck ?? []
    const exiled = []
    let hit = null
    while (deck.length > 0) {
      const top = deck.pop()
      top.exiledFaceDown = false
      exiled.push(top)
      ctx.events.push({ type: 'card-exiled', cardId: top.id, seatId: controller.id, cardName: top.name, fromZone: 'library' })
      const head = String(top.type_line ?? '').split('//', 1)[0]
      const mv = Number.isSafeInteger(top.cmc) ? top.cmc : 0
      if (/\b(?:Instant|Sorcery)\b/i.test(head) && mv < castMv) {
        hit = top
        break
      }
    }
    controller.deckCount = deck.length
    const rest = exiled.filter((c) => c !== hit)
    if (hit) {
      hit.landImpulsePermission = {
        kind: 'castNonland',
        free: true,
        controllerSeatId: controller.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        duration: 'endOfCurrentTurn',
        grantedTurnNumber: ctx.turnState.turnNumber,
      }
      controller.exileCards ??= []
      controller.exileCards.push(hit)
    }
    if (rest.length > 1) shuffleCards(rest)
    deck.unshift(...rest)
    controller.deckCount = deck.length
    return undefined
  },
  describe: () => 'Codie exile until instant/sorcery with lesser MV, free cast UEOT, rest bottom random',
})

export const TOKENS_COPY_AND_CASCADE_OPS = [
  avernaCascadeLandChoice,
  becomeTreasureArtifact,
  createAttachedAuraToken,
  createCopyTokenFromCard,
  createTokenAndMillRepeat,
  exileNonCastNontokenCreaturesThisTurn,
  exileOtherTokensCreatedWithSource,
  lightningStormDamage,
  lightningStormRetarget,
  p64aLucyMacLeanCopyToken,
  p64dMobilizeX,
  p64dOdricBloodTokens,
  p64eCreateArtifactOnlyCopyTokenFromExile,
  p64fCodieCascade,
]
