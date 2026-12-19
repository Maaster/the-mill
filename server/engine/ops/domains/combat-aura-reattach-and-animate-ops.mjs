// Comprehensive Rules domain effect operations: combat-aura-attach.

import {
  getCardActivatedAbilityDefinition,
  getCardLandRulesDefinitions,
  getCardRuleDefinition,
  getCardRuleStatics,
  getCardTriggers,
} from '../../../card-rules.mjs'
import { addCopyLayer, getSculptingSteelOriginalCharacteristics, SCULPTING_STEEL_COPY_FIELDS } from '../../../card-rules/card-copy.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature, isProtectedFromCard } from '../../../rules-characteristics.mjs'
import { canAuraEnchantCreature, putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import {
  canSacrificePermanentForRules,
  destroyPermanentForRules,
  exilePermanentForRules,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { returnCardToGraveyardUnmoved } from '../../../rules-state/graveyard-moves.mjs'
import { phaseOutPermanent } from '../../../rules-state/rules-phasing.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { activatedAbility, triggeredAbility } from '../../ability-builders.mjs'
import { upFaceValues } from '../../copy-exceptions.mjs'
import { createDelayedTrigger, END_OF_COMBAT_STEP_EVENT } from '../../delayed.mjs'
import { matchesObject, OBJECT_FILTER } from '../../filters.mjs'
import { lowerGrantedManaInstructions } from '../../mana-ability-helpers.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, liveSourceEntry, OBJECT_SET, resolveObjects } from '../../refs.mjs'
import { boolean, integer, json, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  defineAdaptedOp,
  isPermanentCard,
  normalizeP64fAnswer,
  readBoundCardIds,
  slotSeatId,
  slotVal,
  typeHead,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import {
  destroyP65eCard,
  findGraveyardCard,
  lookupCardAcrossZones,
  putCardInExile,
  putOntoBattlefieldClean,
  shuffleCardsCopy,
  syncCounts,
} from './op-zone-helpers.mjs'

function isAuraCard(card) {
  const front = String(card?.card_faces?.[0]?.type_line ?? card?.type_line ?? '').split('//', 1)[0]
  return /\bAura\b/i.test(front)
}

// ---------------------------------------------------------------------------
// 25. Equipoise (#49): For each land target player controls in excess of yours,
//     choose a land they control -> phase out; repeat for artifacts and creatures.
// ---------------------------------------------------------------------------
const p64eEquipoise = defineOp({
  op: 'p64eEquipoise',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const target = ctx.seats.find((s) => s.id === slotSeatId(ctx) && !s.isEliminated)
    if (!controller || !target) return undefined
    const KINDS = ['Land', 'Artifact', 'Creature']
    const state = resume?.state ?? { kindIndex: 0 }
    if (resume?.state) {
      const pickedIds = resume.answer?.selectedValues ?? resume.answer?.cardIds ?? []
      for (const id of pickedIds) {
        ctx.events.push(...phaseOutPermanent(ctx.seats, id))
      }
      state.kindIndex += 1
    }
    const matchingOf = (seat, typeName) => (seat.battlefieldCards ?? []).filter((p) => {
      const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return new RegExp(`\\b${typeName}\\b`, 'i').test(String(ch?.typeLine ?? p.type_line ?? ''))
    })
    while (state.kindIndex < KINDS.length) {
      const kind = KINDS[state.kindIndex]
      const mine = matchingOf(controller, kind)
      const theirs = matchingOf(target, kind)
      const excess = theirs.length - mine.length
      if (excess > 0) {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: controller.id,
            prompt: `Equipoise: choose ${excess} ${kind.toLowerCase()}(s) target player controls to phase out.`,
            min: excess,
            max: excess,
            options: theirs.map((p) => ({ id: p.id, name: String(p.name ?? 'Card').slice(0, 200), seatId: p.ownerSeatId ?? ctx.stackObject.controllerSeatId ?? 1 })),
          },
          state,
        }
      }
      state.kindIndex += 1
    }
    return undefined
  },
  describe: () => 'Equipoise phase out excess lands, artifacts, and creatures',
})

// ---------------------------------------------------------------------------
// 32. Glimpse of Tomorrow (#61): Shuffle all permanents you own into library,
//     reveal that many, put non-Aura permanents -> BF, then Auras -> BF, rest bottom random.
// ---------------------------------------------------------------------------
const p64eGlimpseOfTomorrow = defineOp({
  op: 'p64eGlimpseOfTomorrow',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    let ownedCount = 0
    for (const s of ctx.seats) {
      const owned = (s.battlefieldCards ?? []).filter((p) => (p.ownerSeatId ?? s.id) === controller.id)
      for (const p of owned) {
        const idx = s.battlefieldCards.findIndex((x) => x.id === p.id)
        if (idx < 0) continue
        s.battlefieldCards.splice(idx, 1)
        s.battlefieldCount = s.battlefieldCards.length
        ownedCount += 1
        if (p.isToken !== true) {
          controller.mainDeck.push(p)
        }
      }
    }
    controller.mainDeck = shuffleCardsCopy(controller.mainDeck)
    controller.deckCount = controller.mainDeck.length
    const revealed = []
    for (let i = 0; i < ownedCount && controller.mainDeck.length > 0; i += 1) {
      revealed.push(controller.mainDeck.pop())
    }
    controller.deckCount = controller.mainDeck.length
    const nonAuraPerms = []
    const auras = []
    const rest = []
    for (const c of revealed) {
      if (isPermanentCard(c) && !isAuraCard(c)) nonAuraPerms.push(c)
      else if (isAuraCard(c)) auras.push(c)
      else rest.push(c)
    }
    for (const c of nonAuraPerms) {
      if (!putOntoBattlefieldClean(ctx, c, controller, 'library')) rest.push(c)
    }
    for (const a of auras) {
      const host = ctx.seats.flatMap((s) => s.battlefieldCards ?? []).find((p) => !isAuraCard(p))
      if (host && putOntoBattlefieldClean(ctx, a, controller, 'library')) {
        a.attachedToCardId = host.id
      } else {
        rest.push(a)
      }
    }
    if (rest.length > 0) {
      controller.mainDeck.unshift(...shuffleCardsCopy(rest))
      controller.deckCount = controller.mainDeck.length
    }
    return undefined
  },
  describe: () => 'Glimpse of Tomorrow shuffle owned permanents, reveal that many, put permanents then Auras',
})

// ---------------------------------------------------------------------------
// 47. Simic Guildmage (#16): attach target Aura to another permanent with the same controller
// ---------------------------------------------------------------------------
const p64fSimicMoveAura = defineAdaptedOp({
  op: 'p64fSimicMoveAura',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const auraId = ctx.stackObject?.targetCardId ?? ctx.stackObject?.targets?.[0]?.cardId
    if (!auraId) return undefined
    const auraFound = findBattlefieldCard(ctx.seats, auraId)
    if (!auraFound || typeof auraFound.card.attachedToCardId !== 'string') return undefined
    const hostFound = findBattlefieldCard(ctx.seats, auraFound.card.attachedToCardId)
    if (!hostFound) return undefined

    const candidates = (hostFound.seat.battlefieldCards ?? []).filter((perm) => {
      if (perm.id === hostFound.card.id || perm.id === auraFound.card.id) return false
      return canAuraEnchantCreature(ctx.seats, ctx.turnState, auraFound.card, perm, auraFound.seat.id)
    })
    if (candidates.length === 0) return undefined

    let dest = candidates[0]
    if (candidates.length > 1) {
      if (resume.stage !== 'destChosen') {
        return {
          suspend: {
            stage: 'destChosen',
            decision: {
              kind: 'chooseObjects',
              chooserSeatId: controller.id,
              prompt: `Simic Guildmage: choose another permanent controlled by ${hostFound.seat.playerName ?? `Player ${hostFound.seat.id}`} to attach ${auraFound.card.name} to.`,
              min: 1,
              max: 1,
              cardIds: candidates.map((c) => c.id),
            },
          },
        }
      }
      const pickedId = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds[0] : null
      dest = candidates.find((c) => c.id === pickedId) ?? candidates[0]
    }
    auraFound.card.attachedToCardId = dest.id
    ctx.events.push({ type: 'permanent-became-attached', cardId: auraFound.card.id, targetCardId: dest.id, seatId: auraFound.seat.id })
    return undefined
  },
  describe: () => 'attach target Aura to another permanent with the same controller',
})

// ============================================================================
// 12. p65cSecretInvasion — Secret Invasion: exile target other creature until
//     Aura leaves, enchanted creature becomes copy until Aura leaves
// ============================================================================
const p65cSecretInvasion = defineOp({
  op: 'p65cSecretInvasion',
  fields: { targetCardId: optional(string({ maxLength: 64 })) },
  execute(ctx, step) {
    if (!step.targetCardId) return undefined
    const aura = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!aura || typeof aura.attachedToCardId !== 'string') return undefined
    const enchanted = findBattlefieldCard(ctx.seats, aura.attachedToCardId)
    const exiledTarget = findBattlefieldCard(ctx.seats, step.targetCardId)
    if (!enchanted || !exiledTarget || exiledTarget.card.id === enchanted.card.id) return undefined

    const snapshot = structuredClone(exiledTarget.card)
    const exiled = exilePermanentForRules(ctx.seats, ctx.turnState, exiledTarget.card.id)
    if (!exiled) return undefined
    ctx.events.push({ ...exiled.event, sourceCardId: aura.id })
    if (exiledTarget.card.isToken !== true) {
      const inExile = ctx.seats.flatMap((s) => s.exileCards ?? []).find((c) => c.id === exiledTarget.card.id)
      if (inExile) {
        inExile.exiledUntilSourceLeavesCardId = aura.id
        inExile.exiledUntilSourceLeavesExits = aura.battlefieldExits ?? 0
        inExile.exiledWithCardId = aura.id
        inExile.exiledWithSourceExits = aura.battlefieldExits ?? 0
      }
    }

    const host = enchanted.card
    const up = upFaceValues(snapshot)
    const rule = getCardRuleDefinition(snapshot)
    const statics = getCardRuleStatics(snapshot)
    const activated = getCardActivatedAbilityDefinition(snapshot, ctx.seats, { includeSuppressed: true })?.activatedAbilities ?? []
    const land = getCardLandRulesDefinitions(snapshot)
    const copiedExceptions = (snapshot.copiedTriggeredAbilities ?? []).filter((t) => t.granted !== true)
    const triggers = getCardTriggers(snapshot)
    addCopyLayer(host, { untilSourceLeavesCardId: aura.id, exits: aura.battlefieldExits ?? 0 }, () => {
      if (host.sculptingSteelCopied !== true || !host.sculptingSteelOriginalCharacteristics) {
        host.sculptingSteelOriginalCharacteristics = getSculptingSteelOriginalCharacteristics(host)
        host.becameCopyOriginalTriggers = Object.hasOwn(host, 'copiedTriggeredAbilities')
          ? structuredClone(host.copiedTriggeredAbilities) : null
      }
      for (const field of SCULPTING_STEEL_COPY_FIELDS) {
        if (Object.hasOwn(up, field)) host[field] = structuredClone(up[field])
        else delete host[field]
      }
      host.copiedActivatedAbilities = structuredClone(activated)
      if (rule) host.copiedCardRuleDefinition = structuredClone(rule)
      else delete host.copiedCardRuleDefinition
      host.copiedCardRuleStatics = statics
      if (Array.isArray(land) && land.some(Boolean)) host.copiedCardLandRulesDefinitions = land
      else delete host.copiedCardLandRulesDefinitions
      const granted = (host.copiedTriggeredAbilities ?? []).filter((t) => t.granted === true)
      const combined = [...granted, ...copiedExceptions, ...triggers].map((t) => structuredClone(t))
      if (combined.length > 0) host.copiedTriggeredAbilities = combined
      else delete host.copiedTriggeredAbilities
      host.sculptingSteelCopied = true
    })
    ctx.events.push({ type: 'permanent-copied', cardId: host.id, targetCardId: snapshot.id, seatId: enchanted.seat.id, cardName: host.name })
    return undefined
  },
  describe: () => 'exile target creature and have enchanted creature copy it until Aura leaves',
})

// ---------------------------------------------------------------------------
// 24. Infectious Rage (#36): return Aura from GY attached to random legal creature
// ---------------------------------------------------------------------------
const p65dInfectiousRageReturn = defineOp({
  op: 'p65dInfectiousRageReturn',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const sourceId = ctx.stackObject.sourceCardId
    if (!controller || typeof sourceId !== 'string') return undefined
    let auraSeat = null
    let auraIdx = -1
    for (const s of ctx.seats ?? []) {
      const idx = (s.graveyardCards ?? []).findIndex((c) => c.id === sourceId)
      if (idx >= 0) {
        auraSeat = s
        auraIdx = idx
        break
      }
    }
    if (!auraSeat || auraIdx < 0) return undefined
    const auraCard = auraSeat.graveyardCards[auraIdx]
    const legalHosts = []
    for (const s of ctx.seats ?? []) {
      if (!s || s.isEliminated) continue
      for (const perm of s.battlefieldCards ?? []) {
        const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(perm, ch)) continue
        if (canAuraEnchantCreature(auraCard, { card: perm, seat: s }, controller.id, ctx.seats, ctx.turnState)) {
          legalHosts.push({ card: perm, seat: s })
        }
      }
    }
    if (legalHosts.length === 0) return undefined
    const picked = legalHosts[randomInt(legalHosts.length)]
    auraSeat.graveyardCards.splice(auraIdx, 1)
    auraSeat.graveyardCount = auraSeat.graveyardCards.length
    auraCard.attachedToCardId = picked.card.id
    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, auraCard, ctx.events, 'graveyard')
    const placed = findBattlefieldCard(ctx.seats, auraCard.id)?.card
    if (placed) placed.attachedToCardId = picked.card.id
    return undefined
  },
  describe: () => 'choose a creature at random this Aura can enchant and return it to the battlefield attached',
})

// ============================================================================
// #2 Animate Dead & #8 Dance of the Dead:
//    When this Aura enters, if it's on the battlefield, it loses "enchant creature
//    card in a graveyard" and gains "enchant creature put onto the battlefield with
//    this Aura." Return enchanted creature card to the battlefield [tapped] under
//    your control and attach this Aura to it. When this Aura leaves the battlefield,
//    that creature's controller sacrifices it.
// ============================================================================
const p65eAnimateDeadEnter = defineOp({
  op: 'p65eAnimateDeadEnter',
  fields: { entersTapped: optional(boolean()) },
  execute(ctx, step) {
    const auraEntry = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!auraEntry) return undefined // Intervening-if: if it's not on the battlefield, do nothing.
    const aura = auraEntry.card
    const gyCardId = aura.attachedToGraveyardCardId
    if (typeof gyCardId !== 'string') return undefined
    const gyFound = findGraveyardCard(ctx.seats, gyCardId)
    if (!gyFound || !/\bCreature\b/i.test(typeHead(gyFound.card))) return undefined

    const controllerSeat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controllerSeat) return undefined

    // Remove from graveyard and put onto battlefield under Aura's controller.
    const [creatureCard] = gyFound.seat.graveyardCards.splice(gyFound.index, 1)
    syncCounts(gyFound.seat)
    delete aura.attachedToGraveyardCardId

    putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controllerSeat, creatureCard, ctx.events, 'graveyard')
    const entered = findBattlefieldCard(ctx.seats, creatureCard.id)
    if (!entered) return undefined
    if (step.entersTapped === true) {
      entered.card.rotation = 90
      entered.card.tapped = true
    }

    // Aura loses "enchant creature card in a graveyard" and gains "enchant creature put onto the battlefield with this Aura."
    aura.p65eAnimateDeadTargetId = entered.card.id
    aura.p65eAnimateDeadTargetExits = entered.card.battlefieldExits ?? 0
    aura.attachedToCardId = entered.card.id

    // Delayed trigger: When this Aura leaves the battlefield, that creature's controller sacrifices it.
    const targetId = entered.card.id
    const targetExits = entered.card.battlefieldExits ?? 0
    createDelayedTrigger(ctx, {
      when: { events: ['leaves-battlefield', 'aura-put-into-graveyard'], card: { cardId: aura.id } },
      label: `When ${aura.name} leaves the battlefield, sacrifice ${entered.card.name}.`,
      program: [{ op: 'p65eAnimateDeadSacrifice', cardId: targetId, expectedExits: String(targetExits) }],
    })
    return undefined
  },
  describe: () => 'return enchanted graveyard creature to battlefield and attach Aura',
})

const p65eAnimateDeadSacrifice = defineOp({
  op: 'p65eAnimateDeadSacrifice',
  fields: { cardId: string({ maxLength: 80 }), expectedExits: optional(string({ maxLength: 20 })) },
  execute(ctx, step) {
    const entry = findBattlefieldCard(ctx.seats, step.cardId)
    if (!entry) return undefined
    if (step.expectedExits !== undefined && String(entry.card.battlefieldExits ?? 0) !== step.expectedExits) {
      return undefined // CR 400.7: left and returned as a new object.
    }
    if (!canSacrificePermanentForRules(ctx.seats, entry.card.id, ctx.turnState)) {
      return undefined
    }
    const sacRes = sacrificePermanentForRules(ctx.seats, ctx.turnState, entry.card.id)
    if (sacRes?.events) ctx.events.push(...sacRes.events)
    return undefined
  },
  describe: () => 'sacrifice creature reanimated by Aura when Aura leaves',
})

// ============================================================================
// #85 Fires of Mount Doom:
//     Exile the top card of your library. You may play that card this turn.
//     When you play a card this way, Fires of Mount Doom deals 2 damage to each player.
// ============================================================================
const p65eFiresOfMountDoomExile = defineOp({
  op: 'p65eFiresOfMountDoomExile',
  fields: {},
  execute(ctx) {
    const you = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!you) return undefined
    const top = you.mainDeck?.[0]
    if (!top) return undefined
    const moved = moveCardToExile(ctx.seats, { id: top.id, sourceZone: 'library', sourceSeatId: you.id, targetSeatId: you.id })
    if (!moved.ok) return undefined
    const inExile = (you.exileCards ?? []).find((c) => c.id === top.id)
    if (inExile) {
      inExile.landImpulsePermission = {
        controllerSeatId: you.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        kind: 'play',
        duration: 'endOfCurrentTurn',
        grantedAtTurnNumber: ctx.turnState.turnNumber,
        firesOfMountDoomDamage: 2,
      }
      createDelayedTrigger(ctx, {
        when: { events: ['land-played', 'spell-cast'], card: { cardId: top.id }, fromZone: 'exile', seat: 'you' },
        expires: 'endOfTurn',
        label: 'Fires of Mount Doom deals 2 damage to each player.',
        program: [{ do: 'forEach', players: 'all', bind: 'p', body: [{ op: 'dealDamage', amount: 2, targetSeatId: { binding: 'p' } }] }],
      })
    }
    ctx.events.push({ type: 'card-exiled', seatId: you.id, cardId: top.id, fromZone: 'library' })
    syncCounts(you)
    return undefined
  },
  describe: () => 'exile top card for play this turn; playing it deals 2 damage to each player',
})

// ---------------------------------------------------------------------------
// 2. #3 Aura Graft: gain control of target Aura, bind other legal hosts & reattach
// ---------------------------------------------------------------------------
const p65fAuraGraftGainAndBind = defineOp({
  op: 'p65fAuraGraftGainAndBind',
  fields: {
    auraCardId: string({ maxLength: 64 }),
    bindCandidates: BINDING_NAME,
  },
  execute(ctx, step) {
    ctx.bindings[step.bindCandidates] = []
    const found = findBattlefieldCard(ctx.seats, step.auraCardId)
    if (!found) return undefined
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const aura = found.card
    const oldHostId = aura.attachedToCardId
    // Gain control of target Aura indefinitely (Layer 2 permanent control change).
    if (found.seat.id !== controller.id) {
      found.seat.battlefieldCards = found.seat.battlefieldCards.filter((c) => c.id !== aura.id)
      controller.battlefieldCards.push(aura)
      ctx.events.push({ type: 'control-changed', cardId: aura.id, fromSeatId: found.seat.id, toSeatId: controller.id })
    }
    pushContinuous(ctx, {
      targetCardId: aura.id,
      targetBattlefieldExits: aura.battlefieldExits ?? 0,
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: controller.id,
      duration: 'permanent',
      layer: 'control',
      operation: { type: 'setController', seatId: controller.id },
    })
    // Find all OTHER permanents on battlefield that this Aura can legally enchant.
    const candidates = []
    for (const seat of ctx.seats) {
      if (seat.isEliminated) continue
      for (const perm of seat.battlefieldCards ?? []) {
        if (perm.id === aura.id || perm.id === oldHostId) continue
        if (canAuraEnchantCreature(aura, { card: perm, seat }, controller.id, ctx.seats, ctx.turnState)) {
          candidates.push({ cardId: perm.id, seatId: seat.id })
        }
      }
    }
    ctx.bindings[step.bindCandidates] = candidates
    return undefined
  },
  describe: () => 'gain control of target Aura and find legal permanents it can enchant',
})

const p65fReattachAura = defineOp({
  op: 'p65fReattachAura',
  fields: {
    auraCardId: string({ maxLength: 64 }),
    hostFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const auraFound = findBattlefieldCard(ctx.seats, step.auraCardId)
    const [hostId] = readBoundCardIds(ctx, step.hostFrom)
    if (!auraFound || !hostId) return undefined
    const hostFound = findBattlefieldCard(ctx.seats, hostId)
    if (!hostFound) return undefined
    auraFound.card.attachedToCardId = hostFound.card.id
    ctx.events.push({
      type: 'permanent-attached',
      cardId: auraFound.card.id,
      targetCardId: hostFound.card.id,
      seatId: auraFound.seat.id,
    })
    return undefined
  },
  describe: () => 'attach Aura to another permanent',
})

// ---------------------------------------------------------------------------
// 5. #11 Dwarven Sea Clan: delayed end-of-combat 2 damage to target creature
// ---------------------------------------------------------------------------
const p65fScheduleEndOfCombatDamage = defineOp({
  op: 'p65fScheduleEndOfCombatDamage',
  fields: {
    targetCardId: string({ maxLength: 64 }),
    amount: integer({ min: 1, max: 20 }),
  },
  execute(ctx, step) {
    const target = findBattlefieldCard(ctx.seats, step.targetCardId)
    if (!target) return undefined
    createDelayedTrigger(ctx, {
      label: `${ctx.stackObject.cardSnapshot?.name ?? 'Source'} deals ${step.amount} damage at end of combat.`,
      when: { events: [END_OF_COMBAT_STEP_EVENT] },
      program: [{
        op: 'p65fDealDamageIfSameExits',
        targetCardId: target.card.id,
        expectedExits: target.card.battlefieldExits ?? 0,
        amount: step.amount,
      }],
    })
    return undefined
  },
  describe: (step) => `schedule ${step.amount} damage at end of combat`,
})

// ---------------------------------------------------------------------------
// 34. #82 Steer Clear: deal 4 if controlled a Mount as cast, else 2
// ---------------------------------------------------------------------------
const p65fSteerClearDamage = defineOp({
  op: 'p65fSteerClearDamage',
  fields: { targetCardId: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const amount = ctx.stackObject?.asCastMount === true ? 4 : 2
    return {
      branch: [{
        op: 'dealDamage',
        ...(typeof ctx.stackObject.sourceCardId === 'string' ? { sourceCardId: ctx.stackObject.sourceCardId } : {}),
        ...(Number.isSafeInteger(ctx.stackObject.controllerSeatId) ? { sourceControllerSeatId: ctx.stackObject.controllerSeatId } : {}),
        targetCardId: step.targetCardId,
        amount,
      }],
    }
  },
  describe: () => 'deal 2 damage (4 if you controlled a Mount as you cast this spell)',
})

// ---------------------------------------------------------------------------
// 4. returnAsAura & returnAsNonAura (Bronzehide Lion, Harold and Bob,
//    Old-Growth Troll, Necromancy, Takklemaggot)
// ---------------------------------------------------------------------------
export const returnAsAura = defineOp({
  op: 'returnAsAura',
  fields: {
    // Source card id (graveyard return) or battlefield permanent ('selfOnBattlefield' for Necromancy)
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    fromBattlefield: optional(literal(true)),
    to: OBJECT_SET,
    enchantWhere: OBJECT_FILTER,
    loseAllAbilities: optional(boolean()),
    grantAbilities: optional(json({ maxLength: 20000 })),
    grantAttachedAbilities: optional(json({ maxLength: 20000 })),
    under: optional(literal('you', 'owner')),
  },
  execute(ctx, step) {
    const [target] = resolveObjects(ctx, step.to)
    if (!target) return undefined

    let aura = null
    let controller = null
    if (step.fromBattlefield === true) {
      const live = liveSourceEntry(ctx)
      if (!live) return undefined
      aura = live.card
      controller = live.seat
    } else {
      const bound = step.cardFrom === undefined ? null : ctx.bindings?.[step.cardFrom]
      const cardId = step.card ?? (Array.isArray(bound) ? bound[0] : bound)?.cardId ?? ctx.stackObject.sourceCardId
      const holder = ctx.seats.find((seat) => (seat.graveyardCards ?? []).some((c) => c.id === cardId))
      const index = holder?.graveyardCards?.findIndex((c) => c.id === cardId) ?? -1
      if (index < 0) return undefined
      aura = holder.graveyardCards[index]
      controller = step.under === 'owner'
        ? holder
        : ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
      if (!controller) return undefined

      // CR 303.4f / 303.4g: verify legal attachment before moving from graveyard.
      const targetChars = deriveCardCharacteristics(target.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (targetChars.cantBeEnchanted === true || targetChars.cantBeEnchantedKeepExisting === true) return undefined
      const auraChars = deriveCardCharacteristics(aura, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (isProtectedFromCard(targetChars, aura, auraChars)) return undefined
      const matchCtx = { ...ctx, stackObject: { ...ctx.stackObject, controllerSeatId: controller.id, sourceCardId: aura.id } }
      if (!matchesObject(matchCtx, target.card, target.seat, step.enchantWhere)) return undefined

      holder.graveyardCards.splice(index, 1)
      holder.graveyardCount = holder.graveyardCards.length
      const entered = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, aura, ctx.events, 'graveyard')
      if (!entered.ok) return step.error ?? entered.error
      if (!entered.entered) {
        returnCardToGraveyardUnmoved(holder, aura)
        return undefined
      }
    }

    const exits = Number.isSafeInteger(aura.battlefieldExits) ? aura.battlefieldExits : 0
    aura.dynamicAuraEnchant = { where: structuredClone(step.enchantWhere), exits, controllerSeatId: controller.id }
    aura.attachedToCardId = target.card.id
    delete aura.invalidAuraAttachment

    // Layer 4: becomes an Aura enchantment (losing creature/other card types & subtypes per CR 205.1a)
    pushContinuous(ctx, {
      targetCardId: aura.id,
      sourceCardId: aura.id,
      controllerSeatId: controller.id,
      duration: 'permanent',
      layer: 'type',
      operation: { type: 'replaceCardTypes', cardTypes: ['Enchantment'], subtypes: ['Aura'], keepFittingSubtypes: false },
    })
    // Layer 6: optionally lose all other abilities BEFORE granting the new Aura abilities
    if (step.loseAllAbilities === true) {
      pushContinuous(ctx, {
        targetCardId: aura.id,
        sourceCardId: aura.id,
        controllerSeatId: controller.id,
        duration: 'permanent',
        layer: 'ability',
        operation: { type: 'removeAllAbilities' },
      })
    }
    if (Array.isArray(step.grantAbilities) && step.grantAbilities.length > 0) {
      pushContinuous(ctx, {
        targetCardId: aura.id,
        sourceCardId: aura.id,
        controllerSeatId: controller.id,
        duration: 'permanent',
        layer: 'ability',
        operation: {
          type: 'grantAbilities',
          activatedAbilities: step.grantAbilities.filter((g) => g.kind === 'activated').map((g) => lowerGrantedManaInstructions(activatedAbility(g))),
          triggeredAbilities: step.grantAbilities.filter((g) => g.kind === 'triggered').flatMap(triggeredAbility),
        },
      })
    }
    if (Array.isArray(step.grantAttachedAbilities) && step.grantAttachedAbilities.length > 0) {
      pushContinuous(ctx, {
        targetCardId: target.card.id,
        sourceCardId: aura.id,
        sourceExits: exits,
        controllerSeatId: controller.id,
        duration: 'whileSourceAttachedToTarget',
        layer: 'ability',
        operation: {
          type: 'grantAbilities',
          activatedAbilities: step.grantAttachedAbilities.filter((g) => g.kind === 'activated').map((g) => lowerGrantedManaInstructions(activatedAbility(g))),
          triggeredAbilities: step.grantAttachedAbilities.filter((g) => g.kind === 'triggered').flatMap(triggeredAbility),
        },
      })
    }
    ctx.events.push({ type: 'aura-attached', cardId: aura.id, seatId: controller.id, targetCardId: target.card.id })
    return undefined
  },
  describe: () => 'return card as an Aura attached to a permanent',
})

export const COMBAT_AURA_REATTACH_AND_ANIMATE_OPS = [
  p64eEquipoise,
  p64eGlimpseOfTomorrow,
  p64fSimicMoveAura,
  p65cSecretInvasion,
  p65dInfectiousRageReturn,
  p65eAnimateDeadEnter,
  p65eAnimateDeadSacrifice,
  p65eFiresOfMountDoomExile,
  p65fAuraGraftGainAndBind,
  p65fReattachAura,
  p65fScheduleEndOfCombatDamage,
  p65fSteerClearDamage,
  returnAsAura,
]
