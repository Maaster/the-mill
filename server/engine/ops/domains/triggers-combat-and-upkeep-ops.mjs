// Comprehensive Rules domain effect operations: triggers-events.

import { getPlayerStatics } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { copySpellForRules, copyStackObjectForRules } from '../../../rules-stack/rules-stack-copies.mjs'
import {
  adjustPermanentCounterForRules,
  exilePermanentForRules,
  getRuntimeArray,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { createTokensForRules } from '../../../rules-state/rules-tokens.mjs'
import { isLegalTarget } from '../../../rules-targeting.mjs'
import { moveCardToExile, moveCardToHand } from '../../../table/card-movement.mjs'
import { createDelayedTrigger, createReflexiveTrigger } from '../../delayed.mjs'
import { registerZevlorNextSpell } from '../../domains/choices-and-players.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { runResumableDamageBatch } from '../../resumable-events.mjs'
import { integer, literal, optional, string } from '../../schema.mjs'
import { becomeCopy } from '../become-copy.mjs'
import { defineOp } from '../define.mjs'
import { parseStat, readBoundCardIds, seatTotalMana, typeHead } from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { cryptoShuffleLibrary, findExileCard, syncCounts } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function playerCantLoseGame(ctx, seatId) {
  const statics = getPlayerStatics(ctx.seats, ctx.turnState, seatId)
  return statics.cantLoseGame === true
}

function queueCountedReflexiveTrigger(ctx, mode, sacCount, targetIds) {
  const controllerSeatId = ctx.stackObject.controllerSeatId
  const targets = targetIds.map((id) => ({
    cardId: id,
    requirePermanent: true,
    requireCreature: true,
    targetBattlefieldExits: findBattlefieldCard(ctx.seats, id)?.card.battlefieldExits ?? 0,
  }))
  const program = mode === 'swashbuckler'
    ? targetIds.map((id) => ({ op: 'modify', objects: { card: id }, addKeywords: ['Double Strike'], duration: 'untilEndOfTurn' }))
    : [
      ...targetIds.map((id) => ({ op: 'tap', objects: { card: id } })),
      { op: 'draw', players: 'you', amount: sacCount },
    ]
  const label = mode === 'swashbuckler'
    ? `Up to ${sacCount} target creatures gain double strike until end of turn.`
    : `Tap up to ${sacCount} target creatures and draw ${sacCount} cards.`
  getRuntimeArray(ctx.turnState, 'stack').push({
    id: randomUUID(),
    kind: 'triggeredAbility',
    controllerSeatId,
    ownerSeatId: controllerSeatId,
    sourceCardId: ctx.stackObject.sourceCardId,
    cardSnapshot: structuredClone(ctx.stackObject.cardSnapshot),
    label,
    targets,
    instructions: [{ type: 'effectProgram', label, program }],
  })
}

// ============================================================================
// #16 Lazav, Familiar Stranger: Put a +1/+1 counter on Lazav. Then you may
//     exile a card from a graveyard. If a creature card was exiled this way,
//     you may have Lazav become a copy of that card until end of turn.
// ============================================================================
const p65aLazavTrigger = defineOp({
  op: 'p65aLazavTrigger',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const lazav = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)

    if (!resume?.state) {
      if (lazav) {
        adjustPermanentCounterForRules(lazav.seat, lazav.card, '+1/+1', 1, ctx.events, ctx.turnState)
      }
      const gyCards = ctx.seats.flatMap((s) => (s.graveyardCards ?? []).map((c) => ({ id: c.id, name: c.name, seatId: s.id })))
      if (gyCards.length === 0) return undefined
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: seat.id,
          prompt: 'Lazav, Familiar Stranger: You may exile a card from a graveyard.',
          min: 0,
          max: 1,
          options: gyCards,
        },
        state: { phase: 'exile' },
      }
    }

    if (resume.state.phase === 'exile') {
      const pickedId = resume.answer?.cardIds?.[0] ?? resume.answer?.selectedCardIds?.[0] ?? resume.answer?.value
      if (!pickedId) return undefined
      let holder = null
      let card = null
      for (const s of ctx.seats) {
        const hit = (s.graveyardCards ?? []).find((c) => c.id === pickedId)
        if (hit) { holder = s; card = hit; break }
      }
      if (!holder || !card) return undefined
      const ownerSeatId = card.ownerSeatId ?? holder.id
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: holder.id, targetSeatId: ownerSeatId })
      if (!moved.ok) return undefined
      ctx.events.push({ type: 'card-exiled', seatId: ownerSeatId, cardId: card.id, cardName: card.name, from: 'graveyard' })
      if (/\bCreature\b/i.test(String(card.type_line ?? '')) && findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: `Have Lazav, Familiar Stranger become a copy of ${card.name} until end of turn?`,
            options: [
              { value: 'yes', label: `Become a copy of ${card.name} until end of turn` },
              { value: 'no', label: 'Decline' },
            ],
          },
          state: { phase: 'copy', exiledCardId: card.id },
        }
      }
      return undefined
    }

    if (resume.state.phase === 'copy') {
      const choice = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      if (choice !== 'yes') return undefined
      const liveLazav = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
      if (!liveLazav) return undefined
      let exiledCard = null
      for (const s of ctx.seats) {
        const hit = (s.exileCards ?? []).find((c) => c.id === resume.state.exiledCardId)
        if (hit) { exiledCard = hit; break }
      }
      if (!exiledCard) return undefined
      becomeCopy.execute(ctx, {
        op: 'becomeCopy',
        card: exiledCard.id,
        anyZone: 'card',
        duration: 'untilEndOfTurn',
      })
      return undefined
    }

    return undefined
  },
})

// ============================================================================
// #36 Lord of the Nazgul: Create 3/3 black Wraith token with menace. Then if you
//     control nine or more Wraiths, Wraiths you control have base P/T 9/9 EOT.
// ============================================================================
const p65aLordOfNazgulTrigger = defineOp({
  op: 'p65aLordOfNazgulTrigger',
  fields: {},
  execute(ctx) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
      targetSeatId: seat.id,
      tokenName: 'Wraith',
      tokenDefinition: {
        typeLine: 'Token Creature — Wraith',
        power: 3,
        toughness: 3,
        colors: ['B'],
        keywords: ['Menace'],
      },
    }, ctx.events, () => ({ baseCount: 1, count: 1 }))

    const wraiths = (seat.battlefieldCards ?? []).filter((perm) => {
      const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const tl = chars?.typeLine ?? perm.type_line ?? ''
      return /\bWraith\b/i.test(tl) || chars?.allCreatureTypes === true
    })
    if (wraiths.length >= 9) {
      for (const w of wraiths) {
        pushContinuous(ctx, {
          targetCardId: w.id,
          targetExits: w.battlefieldExits ?? 0,
          duration: 'untilEndOfTurn',
          createdTurnNumber: ctx.turnState.turnNumber ?? 1,
          layer: 'powerToughnessSet',
          operation: { type: 'setPowerToughness', power: 9, toughness: 9 },
        })
      }
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 22. Numa, Joraga Chieftain (#90): may pay {X}{X}; when you do, reflexive trigger
//     distributes X +1/+1 counters among any number of target Elves
// ---------------------------------------------------------------------------
const p65bNumaCombatPay = defineOp({
  op: 'p65bNumaCombatPay',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const maxX = Math.min(20, Math.floor(seatTotalMana(seat) / 2))

    if (!resume.state) {
      const options = [
        { value: 'decline', label: 'Decline to pay {X}{X}' },
        ...Array.from({ length: maxX + 1 }, (_, x) => ({
          value: String(x),
          label: `Pay {${x * 2}} (X=${x}) to distribute ${x} +1/+1 counter${x === 1 ? '' : 's'} among target Elves`,
        })),
      ]
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: 'Numa, Joraga Chieftain: You may pay {X}{X}. Choose X (or decline).',
          options,
        },
        state: { step: 'chooseX' },
      }
    }
    const val = resume.answer?.value
    if (val === 'decline' || val === undefined) return undefined
    const x = Number.parseInt(String(val), 10)
    if (!Number.isSafeInteger(x) || x < 0 || x > maxX) return undefined
    if (x > 0) {
      const payment = getManaPayment(seat, { generic: x * 2, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 })
      if (!payment) return undefined
      spendManaPayment(seat, payment)
    }
    if (x <= 0) return undefined
    // Queue the reflexive triggered ability ("When you do, distribute X +1/+1 counters among any number of target Elves.")
    const targets = [{
      cardId: 'targetCard',
      requireCreature: true,
      requirePermanent: true,
      requireSubtype: 'Elf',
      minTargets: 1,
      maxTargets: x,
      divideAmount: x,
    }]
    createReflexiveTrigger(ctx, {
      label: `Distribute ${x} +1/+1 counters among any number of target Elves.`,
      targetKind: 'creature',
      targets,
      program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } }, counterType: '+1/+1', amount: { slot: 'dividedAmount', else: 0 } }],
    })
    return undefined
  },
  describe: () => 'optionally pay {X}{X} and queue reflexive trigger to distribute X +1/+1 counters among target Elves',
})

// ============================================================================
// 4. p65cCopyAllStack — Ulalek, Fused Atrocity: copy all spells you control,
//    then copy all other activated and triggered abilities you control
// ============================================================================
const p65cCopyAllStack = defineOp({
  op: 'p65cCopyAllStack',
  fields: {},
  execute(ctx) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const spells = stack.filter((item) => item.kind === 'spell' && item.controllerSeatId === controllerSeatId)
    const abilities = stack.filter((item) =>
      (item.kind === 'activatedAbility' || item.kind === 'triggeredAbility')
      && item.controllerSeatId === controllerSeatId
      && item.id !== ctx.stackObject.id)
    for (const sp of spells) {
      copyStackObjectForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        sourceStackObjectSnapshot: structuredClone(sp),
        mayChooseNewTargets: true,
      }, ctx.events)
    }
    for (const ab of abilities) {
      copyStackObjectForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        sourceStackObjectSnapshot: structuredClone(ab),
        mayChooseNewTargets: true,
      }, ctx.events)
    }
    return undefined
  },
  describe: () => 'copy all spells you control, then copy all other activated and triggered abilities you control',
})

// ============================================================================
// 23. p65cCountedSacrificeReflexive — Swashbuckler Extraordinaire & Nyssa of Traken
// ============================================================================
const p65cCountedSacrificeReflexive = defineOp({
  op: 'p65cCountedSacrificeReflexive',
  decides: true,
  fields: {
    mode: literal('swashbuckler', 'nyssa'),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const state = resume.state ?? { phase: 'sac', sacCount: 0, targetIds: [] }
    const isEligibleSac = (card) => {
      const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const tl = String(chars?.typeLine ?? card.type_line ?? '')
      if (step.mode === 'swashbuckler') return /\bTreasure\b/i.test(tl)
      return /\bArtifact\b/i.test(tl.split(/\s+[—-]\s+/, 1)[0])
    }

    if (resume.state) {
      const val = resume.answer?.value
      if (state.phase === 'sac') {
        if (val === '__done__') {
          if (state.sacCount === 0) return undefined
          state.phase = 'targets'
        } else if (typeof val === 'string') {
          const perm = (controller.battlefieldCards ?? []).find((c) => c.id === val && isEligibleSac(c))
          if (perm && sacrificePermanentForRules(ctx.seats, ctx.turnState, perm.id, ctx.events)) {
            state.sacCount += 1
          }
        }
      } else if (state.phase === 'targets') {
        if (val === '__done__') {
          queueCountedReflexiveTrigger(ctx, step.mode, state.sacCount, state.targetIds)
          return undefined
        }
        if (typeof val === 'string' && !state.targetIds.includes(val)) {
          state.targetIds.push(val)
        }
      }
    }

    if (state.phase === 'sac') {
      const remaining = (controller.battlefieldCards ?? []).filter(isEligibleSac)
      if (remaining.length === 0) {
        if (state.sacCount === 0) return undefined
        state.phase = 'targets'
      } else {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: step.mode === 'swashbuckler'
              ? `Sacrifice a Treasure (${state.sacCount} sacrificed), or finish.`
              : `Sacrifice an artifact (${state.sacCount} sacrificed), or finish.`,
            options: [
              ...remaining.map((c) => ({ value: c.id, label: `Sacrifice ${c.name}` })),
              { value: '__done__', label: state.sacCount > 0 ? `Done sacrificing (${state.sacCount})` : 'Sacrifice none' },
            ],
          },
          state,
        }
      }
    }

    // Choose up to sacCount target creatures for reflexive trigger
    if (state.targetIds.length >= state.sacCount) {
      queueCountedReflexiveTrigger(ctx, step.mode, state.sacCount, state.targetIds)
      return undefined
    }
    const legalCreatures = ctx.seats.flatMap((s) => (s.battlefieldCards ?? []).filter((c) => {
      if (state.targetIds.includes(c.id)) return false
      const chars = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!isCreature(c, chars)) return false
      return isLegalTarget(ctx.seats, ctx.turnState, { cardId: c.id, requirePermanent: true, requireCreature: true },
        controller.id, ctx.stackObject.cardSnapshot, 'ability')
    }))
    if (legalCreatures.length === 0) {
      queueCountedReflexiveTrigger(ctx, step.mode, state.sacCount, state.targetIds)
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: step.mode === 'swashbuckler'
          ? `Choose up to ${state.sacCount} target creatures to gain double strike (${state.targetIds.length}/${state.sacCount}).`
          : `Choose up to ${state.sacCount} target creatures to tap (${state.targetIds.length}/${state.sacCount}).`,
        options: [
          ...legalCreatures.map((c) => ({ value: c.id, label: c.name })),
          { value: '__done__', label: `Finish choosing targets (${state.targetIds.length})` },
        ],
      },
      state,
    }
  },
  describe: () => 'sacrifice artifacts/Treasures and queue a counted-target reflexive trigger',
})

// ============================================================================
// 13. p65cStanggTwin — Stangg: create Stangg Twin and link mutual leave triggers
// ============================================================================
const p65cStanggTwin = defineOp({
  op: 'p65cStanggTwin',
  fields: {},
  execute(ctx) {
    const stangg = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const eventsBefore = ctx.events.length
    const error = createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
      tokenName: 'Stangg Twin',
      count: 1,
      targetSeatId: controllerSeatId,
      tokenDefinition: {
        name: 'Stangg Twin',
        typeLine: 'Token Legendary Creature — Human Warrior',
        power: '3',
        toughness: '4',
        colors: ['R', 'G'],
        keywords: [],
        oracleText: '',
      },
    }, ctx.events, () => ({ baseCount: 1, count: 1 }))
    if (error) return error
    const createdTwinIds = ctx.events.slice(eventsBefore)
      .filter((e) => e.type === 'token-created' && typeof e.cardId === 'string')
      .map((e) => e.cardId)
    if (!stangg || createdTwinIds.length === 0) return undefined
    const leaveEvents = ['creature-died', 'permanent-destroyed', 'permanent-sacrificed', 'creature-exiled', 'permanent-exiled', 'permanent-left-battlefield', 'permanent-returned', 'creature-returned', 'permanent-put-on-library']
    ctx.turnState.delayedTriggers ??= []
    for (const twinId of createdTwinIds) {
      // Exile that token when Stangg leaves the battlefield.
      ctx.turnState.delayedTriggers.push({
        id: randomUUID(),
        controllerSeatId,
        sourceCardId: stangg.id,
        sourceName: 'Stangg',
        label: 'Exile Stangg Twin when Stangg leaves the battlefield.',
        when: { events: leaveEvents, cardId: stangg.id, cardExits: stangg.battlefieldExits ?? 0 },
        bindings: {},
        program: [{ op: 'exilePermanent', objects: { card: twinId } }],
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
      })
      // Sacrifice Stangg when that token leaves the battlefield.
      ctx.turnState.delayedTriggers.push({
        id: randomUUID(),
        controllerSeatId,
        sourceCardId: stangg.id,
        sourceName: 'Stangg',
        label: 'Sacrifice Stangg when Stangg Twin leaves the battlefield.',
        when: { events: leaveEvents, cardId: twinId, cardExits: 0 },
        bindings: {},
        program: [{ op: 'sacrifice', objects: { card: stangg.id } }],
        createdTurnNumber: ctx.turnState.turnNumber ?? 1,
      })
    }
    return undefined
  },
  describe: () => 'create Stangg Twin with mutual leave triggers',
})

const p65dUnboundCopyX = defineOp({
  op: 'p65dUnboundCopyX',
  fields: {},
  execute(ctx) {
    const targetStackId = ctx.stackObject?.eventStackObjectId
    if (typeof targetStackId !== 'string') return undefined
    const item = (ctx.turnState.stack ?? []).find((s) => s.id === targetStackId)
    if (!item) return undefined
    if (item.kind === 'spell') {
      copySpellForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        sourceStackObjectId: targetStackId,
        count: 1,
        chooseNewTargets: true,
      }, ctx.events)
    } else {
      copyStackObjectForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        sourceStackObjectId: targetStackId,
        count: 1,
        chooseNewTargets: true,
      }, ctx.events)
    }
    return undefined
  },
  describe: () => 'copy the triggering instant/sorcery spell or activated ability with X in its cost',
})

// ---------------------------------------------------------------------------
// 46. Unbound Flourishing (#74): double X of permanent spell / copy X instant, sorcery, or activated ability
// ---------------------------------------------------------------------------
const p65dUnboundDoubleX = defineOp({
  op: 'p65dUnboundDoubleX',
  fields: {},
  execute(ctx) {
    const targetStackId = ctx.stackObject?.eventStackObjectId
    if (typeof targetStackId !== 'string') return undefined
    const item = (ctx.turnState.stack ?? []).find((s) => s.id === targetStackId)
    if (!item) return undefined
    const curX = Number.isSafeInteger(item.xValue) ? item.xValue
      : (Number.isSafeInteger(item.cardSnapshot?.spellXValue) ? item.cardSnapshot.spellXValue : null)
    if (curX === null) return undefined
    const nextX = Math.min(999, curX * 2)
    item.xValue = nextX
    if (item.cardSnapshot) item.cardSnapshot.spellXValue = nextX
    return undefined
  },
  describe: () => 'double the value of X on the triggering permanent spell',
})

// ---------------------------------------------------------------------------
// 56. Zevlor, Elturel Exile (#87): register delayed next-spell trigger & resolve copies for each other opponent
// ---------------------------------------------------------------------------
const p65dZevlorRegister = defineOp({
  op: 'p65dZevlorRegister',
  fields: {},
  execute(ctx) {
    registerZevlorNextSpell(ctx.turnState, {
      controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId,
      sourceName: ctx.stackObject.cardSnapshot?.name ?? 'Zevlor, Elturel Exile',
    })
    return undefined
  },
  describe: () => 'register Zevlor delayed copy trigger for next single-opponent-targeted instant or sorcery this turn',
})

// ============================================================================
// #52 Bioplasm:
//     Exile top card of your library. If it's a creature card, this creature
//     gets +X/+Y until end of turn, where X is its power and Y is its toughness.
// ============================================================================
const p65eBioplasmTrigger = defineOp({
  op: 'p65eBioplasmTrigger',
  fields: {},
  execute(ctx) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const top = you.mainDeck?.[0]
    if (!top) return undefined
    const moved = moveCardToExile(ctx.seats, { id: top.id, sourceZone: 'library', sourceSeatId: you.id, targetSeatId: you.id })
    if (!moved.ok) return undefined
    ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: top.id, fromZone: 'library' })
    syncCounts(you)
    if (!/\bCreature\b/i.test(typeHead(top))) return undefined
    const sourceEntry = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!sourceEntry) return undefined
    const p = parseStat(top.power)
    const t = parseStat(top.toughness)
    getRuntimeArray(ctx.turnState, 'continuousEffects').push({
      id: randomUUID(),
      sourceCardId: sourceEntry.card.id,
      controllerSeatId: you.id,
      targetCardId: sourceEntry.card.id,
      layer: 'powerToughnessModify',
      duration: 'untilEndOfTurn',
      timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      operation: { type: 'modifyPowerToughness', power: p, toughness: t },
    })
    ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
    return undefined
  },
  describe: () => 'exile top card; if creature, grant +power/+toughness EOT to source',
})

// ============================================================================
// #36 End-Blaze Epiphany:
//     Deals X damage to target creature. When that creature dies this turn,
//     exile a number of cards from the top of your library equal to its power,
//     then choose a card exiled this way. Until the end of your next turn, you
//     may play that card.
// ============================================================================
const p65eEndBlazeEpiphany = defineOp({
  op: 'p65eEndBlazeEpiphany',
  decides: true,
  fields: { targetCard: string({ maxLength: 80 }), amount: QUANTITY },
  execute(ctx, step, resume = {}) {
    if (resume.state?.__replDamage) {
      const res = runResumableDamageBatch(ctx, [], resume, { outerState: { targetId: resume.state.targetId } })
      if (res.decision) return res
      createDelayedTrigger(ctx, {
        when: { events: ['creature-died'], card: { cardId: resume.state.targetId } },
        expires: 'endOfTurn',
        label: 'Exile cards from top of your library equal to its power, choose one to play until end of your next turn.',
        program: [{ op: 'p65eEndBlazeDies', watchedCardId: resume.state.targetId }],
      })
      return undefined
    }
    const entry = findBattlefieldCard(ctx.seats, step.targetCard)
    if (!entry) return undefined
    const dmg = Math.max(0, evaluateQuantity(ctx, step.amount))
    const targetId = entry.card.id
    if (dmg > 0) {
      const res = runResumableDamageBatch(ctx, [{ targetCardId: targetId, amount: dmg }], {}, { outerState: { targetId } })
      if (res.decision) return res
    }
    // Delayed trigger: When that creature dies this turn (expires at end of turn).
    createDelayedTrigger(ctx, {
      when: { events: ['creature-died'], card: { cardId: targetId } },
      expires: 'endOfTurn',
      label: 'Exile cards from top of your library equal to its power, choose one to play until end of your next turn.',
      program: [{ op: 'p65eEndBlazeDies', watchedCardId: targetId }],
    })
    return undefined
  },
  describe: () => 'deal X damage to target creature and set up dies-this-turn exile-and-play trigger',
})

// ============================================================================
// ============================================================================
// #38 Glimpse the Impossible:
//     Exile top 3 cards of library. May play this turn. At beginning of next
//     end step, if any remain exiled, put them into graveyard, then create a
//     0/1 Eldrazi Spawn token for each card put into graveyard this way.
// ============================================================================
const p65eGlimpseTheImpossible = defineOp({
  op: 'p65eGlimpseTheImpossible',
  fields: {},
  execute(ctx) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const exiledIds = []
    for (let i = 0; i < 3; i += 1) {
      const top = you.mainDeck?.[0]
      if (!top) break
      const moved = moveCardToExile(ctx.seats, { id: top.id, sourceZone: 'library', sourceSeatId: you.id, targetSeatId: you.id })
      if (moved.ok) {
        const inExile = (you.exileCards ?? []).find((c) => c.id === top.id)
        if (inExile) {
          inExile.landImpulsePermission = {
            controllerSeatId: you.id,
            sourceCardId: ctx.stackObject.sourceCardId,
            kind: 'play',
            duration: 'endOfCurrentTurn',
            grantedAtTurnNumber: ctx.turnState.turnNumber,
          }
        }
        exiledIds.push(top.id)
        ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: top.id, fromZone: 'library' })
      }
    }
    syncCounts(you)
    if (exiledIds.length > 0) {
      createDelayedTrigger(ctx, {
        when: { events: ['end-step-begins', 'turn-end-step-begins'] },
        label: 'Put remaining Glimpse the Impossible exiled cards into your graveyard and create Eldrazi Spawn tokens.',
        program: [{ op: 'p65eGlimpseEndStep', cardIdsCsv: exiledIds.join(',') }],
      })
    }
    return undefined
  },
  describe: () => 'exile top 3 for play this turn and schedule end-step graveyard/Spawn trigger',
})

const p65eGrantHasteAndEndStepSacrificeToCastSpell = defineOp({
  op: 'p65eGrantHasteAndEndStepSacrificeToCastSpell',
  fields: { castFrom: BINDING_NAME },
  execute(ctx, step) {
    const castEntry = [ctx.bindings[step.castFrom]].flat()[0]
    const cardId = castEntry?.cardId
    if (typeof cardId !== 'string') return undefined
    const stackObj = (ctx.turnState.stack ?? []).find((s) => s.kind === 'spell' && s.cardSnapshot?.id === cardId)
    if (!stackObj) return undefined
    if (!/\bCreature\b/i.test(typeHead(stackObj.cardSnapshot))) return undefined
    stackObj.p65eGrantHasteAndEndStepSac = true
    return undefined
  },
  describe: () => 'mark cast creature spell to enter with haste and end-step sacrifice trigger',
})

const p65fDealDamageIfSameExits = defineOp({
  op: 'p65fDealDamageIfSameExits',
  fields: {
    targetCardId: string({ maxLength: 64 }),
    expectedExits: integer({ min: 0, max: 999 }),
    amount: integer({ min: 1, max: 50 }),
  },
  execute(ctx, step) {
    const found = findBattlefieldCard(ctx.seats, step.targetCardId)
    if (!found || (found.card.battlefieldExits ?? 0) !== step.expectedExits) return undefined
    return {
      branch: [{
        op: 'dealDamage',
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
        ...(Number.isSafeInteger(ctx.stackObject.controllerSeatId) ? { sourceControllerSeatId: ctx.stackObject.controllerSeatId } : {}),
        targetCardId: found.card.id,
        amount: step.amount,
      }],
    }
  },
  describe: () => 'deal delayed damage if target is still the same object',
})

// ---------------------------------------------------------------------------
// 29. #84 Wake to Slaughter: split up to 2 target graveyard creatures
// ---------------------------------------------------------------------------
const p65fWakeToSlaughterResolve = defineOp({
  op: 'p65fWakeToSlaughterResolve',
  fields: {
    allCardsFrom: BINDING_NAME,
    chosenForHandFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const allIds = readBoundCardIds(ctx, step.allCardsFrom)
    const [handId] = readBoundCardIds(ctx, step.chosenForHandFrom)
    for (const id of allIds) {
      const card = (seat.graveyardCards ?? []).find((c) => c.id === id)
      if (!card) continue
      if (id === handId || allIds.length === 1) {
        moveCardToHand(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: seat.id, targetSeatId: seat.id })
      } else {
        seat.graveyardCards = seat.graveyardCards.filter((c) => c.id !== card.id)
        seat.graveyardCount = seat.graveyardCards.length
        const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'graveyard')
        if (entered) {
          pushContinuous(ctx, {
            targetCardId: card.id,
            targetBattlefieldExits: card.battlefieldExits ?? 0,
            sourceCardId: ctx.stackObject.sourceCardId,
            controllerSeatId: seat.id,
            duration: 'permanent',
            layer: 'ability',
            operation: { type: 'addKeywords', keywords: ['Haste'] },
          })
          const turnNumber = ctx.turnState.turnNumber + (ctx.turnState.step === 'endStep' ? 1 : 0)
          card.exileAtNextEndStepTurnNumber = turnNumber
          card.exileAtNextEndStepControllerSeatId = seat.id
        }
      }
    }
    return undefined
  },
  describe: () => 'return chosen creature to hand and reanimate the other with haste and delayed exile',
})

export const resolveQuenchableFireUpkeep = defineOp({
  op: 'resolveQuenchableFireUpkeep',
  fields: {
    paymentId: string({ maxLength: 64 }),
    amount: integer({ min: 1, max: 99 }),
    targetSeatId: optional(integer({ min: 1, max: 16 })),
    targetCardId: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const list = ctx.turnState.pendingPayBeforeStepEffects ?? []
    const idx = list.findIndex((e) => e.id === step.paymentId)
    const entry = idx >= 0 ? list[idx] : null
    if (idx >= 0) list.splice(idx, 1)
    if (entry?.paid === true) return undefined
    if (Number.isSafeInteger(step.targetSeatId)) {
      const seat = ctx.seats.find((s) => s.id === step.targetSeatId && !s.isEliminated)
      if (seat) {
        seat.lifeTotal -= step.amount
        ctx.events.push({ type: 'damage-dealt', sourceCardId: ctx.stackObject.sourceCardId, targetSeatId: seat.id, amount: step.amount, combat: false })
      }
    } else if (typeof step.targetCardId === 'string') {
      const found = findBattlefieldCard(ctx.seats, step.targetCardId)
      if (found) {
        const cur = getCounterAmount(found.card, 'loyalty')
        if (cur > 0) adjustPermanentCounter(found.card, 'loyalty', -Math.min(cur, step.amount))
        ctx.events.push({ type: 'damage-dealt', sourceCardId: ctx.stackObject.sourceCardId, targetCardId: found.card.id, seatId: found.seat.id, amount: step.amount, combat: false })
      }
    }
    return undefined
  },
  describe: () => 'deal delayed Quenchable Fire damage if {U} was not paid before upkeep',
})

export const TRIGGERS_COMBAT_AND_UPKEEP_OPS = [
  p65aLazavTrigger,
  p65aLordOfNazgulTrigger,
  p65bNumaCombatPay,
  p65cCopyAllStack,
  p65cCountedSacrificeReflexive,
  p65cStanggTwin,
  p65dUnboundCopyX,
  p65dUnboundDoubleX,
  p65dZevlorRegister,
  p65eBioplasmTrigger,
  p65eEndBlazeEpiphany,
  p65eGlimpseTheImpossible,
  p65eGrantHasteAndEndStepSacrificeToCastSpell,
  p65fDealDamageIfSameExits,
  p65fWakeToSlaughterResolve,
  resolveQuenchableFireUpkeep,
]
