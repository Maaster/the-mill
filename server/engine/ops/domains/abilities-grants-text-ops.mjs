// Comprehensive Rules domain effect operations: abilities-grants-text.

import {
  getCardActivatedAbilities,
  getCardActivatedAbilityDefinition,
  getCardLandRulesDefinitions,
  getCardRuleDefinition,
  getCardRuleStatics,
  getCardSpell,
  getCardTriggers,
} from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getRuntimeArray } from '../../../rules-state.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { upFaceValues } from '../../copy-exceptions.mjs'
import { createDelayedTrigger } from '../../delayed.mjs'
import { CONCERTED_EFFORT_KEYWORDS, extractKeywordMatches, grantPerSeatShroudBypass } from '../../domains/combat-statics.mjs'
import { grantSoulfireNextSpellToHand, recordQuicksilverAbilities } from '../../domains/zone-statics-and-locks.mjs'
import { BINDING_NAME, liveSourceEntry, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { boolean, json, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  adaptP64fDecision,
  defineAdaptedOp,
  getSourceLki,
  normalizeP64fAnswer,
  readBoundCardIds,
  readFirstCardId,
} from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { lookupCardAcrossZones } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function captureTextBoxSnapshot(card, seats) {
  const existing = card?.textBoxExchange
  if (existing?.snapshot) return structuredClone(existing.snapshot)
  const up = upFaceValues(card)
  const rule = getCardRuleDefinition(card)
  const ruleStatics = getCardRuleStatics(card)
  const activated = getCardActivatedAbilityDefinition(card, seats, { includeSuppressed: true })
  const land = getCardLandRulesDefinitions(card)
  const triggers = getCardTriggers(card)
  return {
    oracle_text: up.oracle_text ?? card.oracle_text ?? '',
    keywords: Array.isArray(up.keywords) ? [...up.keywords] : [...(card.keywords ?? [])],
    ...(up.keywordValues ? { keywordValues: structuredClone(up.keywordValues) } : card.keywordValues ? { keywordValues: structuredClone(card.keywordValues) } : {}),
    ...(up.keywordCosts ? { keywordCosts: structuredClone(up.keywordCosts) } : card.keywordCosts ? { keywordCosts: structuredClone(card.keywordCosts) } : {}),
    rule: rule ? structuredClone(rule) : {},
    ruleStatics: [...ruleStatics],
    activated: activated ? structuredClone(activated) : null,
    land: Array.isArray(land) ? structuredClone(land) : [null],
    triggers: structuredClone(triggers),
  }
}

// ---------------------------------------------------------------------------
// 23. Celebr-8000 (#43): apply individual die results & doubles bonus UEOT
// ---------------------------------------------------------------------------
const CELEBR_KEYWORDS = Object.freeze({
  2: 'Menace',
  3: 'Vigilance',
  4: 'Lifelink',
  5: 'Flying',
  6: 'Indestructible',
})

function findCardAnywhere(seats, cardId) {
  if (typeof cardId !== 'string') return null
  for (const seat of seats ?? []) {
    for (const [zone, list] of [
      ['battlefield', seat.battlefieldCards],
      ['graveyard', seat.graveyardCards],
      ['exile', seat.exileCards],
      ['hand', seat.handCards],
      ['library', seat.mainDeck],
    ]) {
      const card = (list ?? []).find((c) => c.id === cardId)
      if (card) return { seat, card, zone }
    }
  }
  return null
}

export const exchangeTextBoxes = defineOp({
  op: 'exchangeTextBoxes',
  fields: {
    objects: optional(OBJECT_SET),
    firstCard: optional(string({ maxLength: 64 })),
    secondCard: optional(string({ maxLength: 64 })),
  },
  execute(ctx, step) {
    const sourceEntry = liveSourceEntry(ctx)
    // CR 611.2b: if the enchantment already left the battlefield, nothing happens.
    if (!sourceEntry) return undefined
    let targets = []
    if (typeof step.firstCard === 'string' && typeof step.secondCard === 'string') {
      const a = findBattlefieldCard(ctx.seats, step.firstCard)
      const b = findBattlefieldCard(ctx.seats, step.secondCard)
      if (a && b) targets = [a, b]
    } else if (step.objects) {
      targets = resolveObjects(ctx, step.objects)
    }
    // CR 701.10a: exchange requires both target creatures to still be on the battlefield.
    if (targets.length !== 2) return undefined
    const [first, second] = targets
    if (first.card.id === second.card.id) return undefined
    const firstSnap = captureTextBoxSnapshot(first.card, ctx.seats)
    const secondSnap = captureTextBoxSnapshot(second.card, ctx.seats)
    const sourceCardId = sourceEntry.card.id
    const sourceExits = Number.isSafeInteger(sourceEntry.card.battlefieldExits) ? sourceEntry.card.battlefieldExits : 0
    first.card.textBoxExchange = {
      sourceCardId,
      sourceExits,
      targetExits: Number.isSafeInteger(first.card.battlefieldExits) ? first.card.battlefieldExits : 0,
      snapshot: secondSnap,
    }
    second.card.textBoxExchange = {
      sourceCardId,
      sourceExits,
      targetExits: Number.isSafeInteger(second.card.battlefieldExits) ? second.card.battlefieldExits : 0,
      snapshot: firstSnap,
    }
    ctx.events.push({ type: 'text-boxes-exchanged', sourceCardId, cardIds: [first.card.id, second.card.id] })
    return undefined
  },
  describe: () => 'exchange the text boxes of two creatures',
})

// ---------------------------------------------------------------------------
// 4. Grant Encore until end of turn (Araumi of the Dead Tide)
// ---------------------------------------------------------------------------
export const grantEncoreUntilEndOfTurn = defineOp({
  op: 'grantEncoreUntilEndOfTurn',
  fields: {
    cardId: json({ maxLength: 200 }),
  },
  execute(ctx, step) {
    const cardId = typeof step.cardId === 'string'
      ? step.cardId
      : step.cardId?.slot ? ctx.stackObject?.[step.cardId.slot] : null
    if (typeof cardId !== 'string') return undefined
    for (const seat of ctx.seats) {
      const card = (seat.graveyardCards ?? []).find((c) => c.id === cardId)
      if (card) {
        card.grantedEncoreUntilTurnNumber = ctx.turnState.turnNumber
        break
      }
    }
    return undefined
  },
  describe: () => 'grant encore until end of turn to a graveyard card',
})

// ---------------------------------------------------------------------------
// 8. Grant inherited activated abilities from another card until EOT
//    (Havengul Lich, Grell Philosopher)
// ---------------------------------------------------------------------------
export const grantInheritedActivatedUntilEot = defineOp({
  op: 'grantInheritedActivatedUntilEot',
  fields: {
    objects: OBJECT_SET,
    fromCardId: optional(json({ maxLength: 200 })),
    fromBinding: optional(BINDING_NAME),
    blueManaAsAnyColor: optional(boolean()),
    manaAsAnyColor: optional(boolean()),
  },
  execute(ctx, step) {
    const slotVal = typeof step.fromCardId === 'string'
      ? step.fromCardId
      : step.fromCardId?.slot ? ctx.stackObject?.[step.fromCardId.slot] : null
    const fromId = readFirstCardId(ctx, step.fromBinding, slotVal)
    if (!fromId) return undefined
    const found = findCardAnywhere(ctx.seats, fromId)
    const stackCard = !found
      ? (ctx.turnState?.stack ?? []).find((s) => s.cardSnapshot?.id === fromId || s.sourceCardId === fromId)?.cardSnapshot
      : null
    const sourceCard = found?.card ?? stackCard
    if (!sourceCard) return undefined
    const own = [
      ...(getCardActivatedAbilityDefinition(sourceCard, ctx.seats, { includeSuppressed: true })?.activatedAbilities ?? []),
      ...(sourceCard.copiedActivatedAbilities ?? []),
    ]
    if (own.length === 0) return undefined
    for (const { card } of resolveObjects(ctx, step.objects)) {
      card.p63dInheritedActivated ??= []
      card.p63dInheritedActivated.push({
        exitsAtGrant: card.battlefieldExits ?? 0,
        untilTurnNumber: ctx.turnState.turnNumber,
        ...(step.blueManaAsAnyColor ? { blueManaAsAnyColor: true } : {}),
        ...(step.manaAsAnyColor ? { manaAsAnyColor: true } : {}),
        abilities: structuredClone(own),
      })
    }
    return undefined
  },
  describe: () => 'grant all activated abilities of a card until end of turn',
})

// ---------------------------------------------------------------------------
// 11. grantStaticEffect (Tenth District Hero -> Mileva, Titania's Song LTB)
// ---------------------------------------------------------------------------
export const grantStaticEffect = defineOp({
  op: 'grantStaticEffect',
  fields: {
    kind: literal('otherCreaturesIndestructible', 'titaniasSongLingering'),
    duration: literal('whileSourceOnBattlefield', 'untilEndOfTurn'),
  },
  execute(ctx, step) {
    const sourceEntry = liveSourceEntry(ctx)
    const sourceCardId = ctx.stackObject.sourceCardId
    const controllerSeatId = ctx.stackObject.controllerSeatId
    if (step.kind === 'otherCreaturesIndestructible') {
      if (!sourceEntry) return undefined
      pushContinuous(ctx, {
        sourceCardId,
        sourceExits: Number.isSafeInteger(sourceEntry.card.battlefieldExits) ? sourceEntry.card.battlefieldExits : 0,
        controllerSeatId,
        duration: 'whileSourceOnBattlefield',
        layer: 'ability',
        affected: { types: ['Creature'], controller: 'you', another: true },
        operation: { type: 'addKeywords', keywords: ['Indestructible'] },
      })
      return undefined
    }
    if (step.kind === 'titaniasSongLingering') {
      // Titania's Song LTB: continues affecting each noncreature artifact until end of turn.
      // Shared b22Ability (CR 613.6) keeps Layer 6 & Layer 7b applying to artifacts animated in Layer 4.
      const affected = { types: ['Artifact'], not: { types: ['Creature'] } }
      pushContinuous(ctx, {
        sourceCardId,
        controllerSeatId,
        duration: 'untilEndOfTurn',
        layer: 'type',
        affected,
        b22Ability: 'manaValueCreature',
        operation: { type: 'addCardType', cardType: 'Creature' },
      })
      pushContinuous(ctx, {
        sourceCardId,
        controllerSeatId,
        duration: 'untilEndOfTurn',
        layer: 'ability',
        affected,
        b22Ability: 'manaValueCreature',
        operation: { type: 'removeAllAbilities' },
      })
      pushContinuous(ctx, {
        sourceCardId,
        controllerSeatId,
        duration: 'untilEndOfTurn',
        layer: 'powerToughnessSet',
        affected,
        b22Ability: 'manaValueCreature',
        operation: { type: 'setPowerToughnessToManaValue' },
      })
    }
    return undefined
  },
  describe: () => 'create a granted static continuous effect',
})

// ---------------------------------------------------------------------------
// 25. Cherished Hatchling (#74): Grant flash to Dinosaurs this turn + delayed trigger granting ETB fight to Dinosaur spells cast this turn.
// ---------------------------------------------------------------------------
const p64aCherishedHatchling = defineOp({
  op: 'p64aCherishedHatchling',
  fields: {},
  execute(ctx) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    addPlayerEffect(ctx.turnState, {
      kind: 'castWithFlash',
      seatId: controllerSeatId,
      spells: { subtype: 'Dinosaur' },
      expires: 'endOfTurn',
      sourceCardId: ctx.stackObject.sourceCardId,
    })
    createDelayedTrigger(ctx, {
      label: 'Cherished Hatchling: Dinosaur spell gains ETB fight trigger.',
      duration: 'untilEndOfTurn',
      repeat: 'thisTurn',
      when: {
        events: ['spell-cast'],
        seat: 'you',
        where: { subtype: 'Dinosaur' },
      },
      eventBindings: { castStackObj: 'eventSpellStackObjectId' },
      program: [{ op: 'p64aGrantSpellEnterFight', stackObjectFrom: 'castStackObj' }],
    })
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 16. Elemental Expressionist (#49): Grant leave-battlefield->exile replacement AND exile trigger until EOT.
// ---------------------------------------------------------------------------
const p64aGrantElementalExpressionist = defineOp({
  op: 'p64aGrantElementalExpressionist',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const turnNumber = ctx.turnState.turnNumber ?? 1
    const timestamp = ctx.turnState.nextEffectTimestamp ?? 1
    ctx.turnState.nextEffectTimestamp = timestamp + 1
    const elementalToken = {
      name: 'Elemental',
      typeLine: 'Token Creature — Elemental',
      power: 4,
      toughness: 4,
      colors: ['U', 'R'],
      keywords: [],
    }
    for (const entry of resolveObjects(ctx, step.objects)) {
      const card = entry.card
      const exits = card.battlefieldExits ?? 0
      // 1) Leave-battlefield -> exile replacement until end of turn.
      card.leaveBattlefieldExileAsAbilityUntilTurnNumber = turnNumber
      // 2) Triggered ability: "When this creature is put into exile, create a 4/4 blue and red Elemental creature token."
      // Each instance triggers separately.
      card.copiedTriggeredAbilities ??= []
      for (const evType of ['creature-exiled', 'permanent-exiled', 'card-exiled']) {
        card.copiedTriggeredAbilities.push({
          eventType: evType,
          filterCardId: 'sourceCard',
          granted: true,
          exitsAtGrant: exits,
          untilTurnNumber: turnNumber,
          grantedAtTimestamp: timestamp,
          instructions: [{
            type: 'effectProgram',
            label: 'When this creature is put into exile, create a 4/4 blue and red Elemental creature token.',
            program: [{ op: 'createTokens', amount: 1, token: elementalToken }],
          }],
        })
      }
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 17. Hellish Rebuke (#50): Until end of turn, opponents' permanents gain
//     "When this permanent deals damage to <caster>, sacrifice this permanent. You lose 2 life."
// ---------------------------------------------------------------------------
const p64aGrantHellishRebuke = defineOp({
  op: 'p64aGrantHellishRebuke',
  fields: {},
  execute(ctx) {
    const casterSeatId = ctx.stackObject.controllerSeatId
    const turnNumber = ctx.turnState.turnNumber ?? 1
    const timestamp = ctx.turnState.nextEffectTimestamp ?? 1
    ctx.turnState.nextEffectTimestamp = timestamp + 1
    for (const seat of ctx.seats) {
      if (seat.id === casterSeatId || seat.isEliminated) continue
      for (const perm of seat.battlefieldCards ?? []) {
        const exits = perm.battlefieldExits ?? 0
        perm.copiedTriggeredAbilities ??= []
        perm.copiedTriggeredAbilities.push({
          eventType: 'damage-dealt',
          filterSourceCardId: 'sourceCard',
          filterPlayerDamage: true,
          filterExactTargetSeatId: casterSeatId,
          granted: true,
          exitsAtGrant: exits,
          untilTurnNumber: turnNumber,
          grantedAtTimestamp: timestamp,
          instructions: [{
            type: 'effectProgram',
            label: 'Sacrifice this permanent. You lose 2 life.',
            program: [
              { op: 'sacrifice', objects: { source: true } },
              { op: 'loseLife', players: 'you', amount: 2 },
            ],
          }],
        })
      }
    }
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 27. Autumn Willow (#71): Until end of turn, Autumn Willow can be targeted
//     by spells and abilities controlled by target player as though it didn't have shroud.
// ---------------------------------------------------------------------------
const p64dAutumnWillowShroudBypass = defineOp({
  op: 'p64dAutumnWillowShroudBypass',
  fields: { player: PLAYER_REF },
  execute(ctx, step) {
    const src = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const targetSeat = resolvePlayer(ctx, step.player)
    if (!src || !targetSeat) return undefined
    grantPerSeatShroudBypass(ctx.turnState, src.card.id, src.card.battlefieldExits ?? 0, targetSeat.id)
    return undefined
  },
  describe: () => 'allow target player to target this creature until end of turn as though it did not have shroud',
})

// ---------------------------------------------------------------------------
// 32. Concerted Effort (#79): Creatures you control gain flying, fear, first strike,
//     double strike, landwalk (each variant), protection (each variant), trample,
//     and vigilance until EOT if a creature you control has that ability.
// ---------------------------------------------------------------------------
const p64dConcertedEffort = defineOp({
  op: 'p64dConcertedEffort',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const creatures = []
    const sharedKeywords = new Set()
    const sharedProtections = new Set()
    for (const perm of controller.battlefieldCards ?? []) {
      const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!isCreature(perm, chars)) continue
      creatures.push(perm)
      const { keywords, protections } = extractKeywordMatches(perm, chars, CONCERTED_EFFORT_KEYWORDS)
      for (const k of keywords) sharedKeywords.add(k)
      for (const p of protections) sharedProtections.add(p)
    }
    if (creatures.length === 0 || (sharedKeywords.size === 0 && sharedProtections.size === 0)) return undefined
    for (const perm of creatures) {
      if (sharedKeywords.size > 0) {
        pushContinuous(ctx, {
          targetCardId: perm.id,
          sourceCardId: ctx.stackObject.sourceCardId,
          duration: 'untilEndOfTurn',
          layer: 'ability',
          operation: { type: 'addKeywords', keywords: [...sharedKeywords] },
        })
      }
      if (sharedProtections.size > 0) {
        pushContinuous(ctx, {
          targetCardId: perm.id,
          sourceCardId: ctx.stackObject.sourceCardId,
          duration: 'untilEndOfTurn',
          layer: 'ability',
          operation: { type: 'addProtectionQualities', qualities: [...sharedProtections] },
        })
      }
    }
    return undefined
  },
  describe: () => 'share listed keywords, landwalk variants, and protection variants among creatures you control until end of turn',
})

const p64fCelebr8000Apply = defineAdaptedOp({
  op: 'p64fCelebr8000Apply',
  fields: {
    rollFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!live) return undefined
    const bound = ctx.bindings?.[step.rollFrom]
    const results = Array.isArray(bound?.results) ? bound.results : []
    if (results.length === 0) return undefined

    let ones = 0
    const keywords = new Set()
    for (const r of results) {
      if (r === 1) ones += 1
      else if (CELEBR_KEYWORDS[r]) keywords.add(CELEBR_KEYWORDS[r])
    }
    const counts = new Map()
    for (const r of results) counts.set(r, (counts.get(r) ?? 0) + 1)
    if ([...counts.values()].some((c) => c >= 2)) {
      keywords.add('Double Strike')
    }

    if (ones > 0) {
      pushContinuous(ctx, {
        sourceCardId: live.card.id,
        controllerSeatId: ctx.stackObject.controllerSeatId,
        targetCardId: live.card.id,
        targetBattlefieldExits: live.card.battlefieldExits ?? 0,
        layer: 'powerToughnessModify',
        duration: 'untilEndOfTurn',
        createdTurnNumber: ctx.turnState.turnNumber,
        operation: { type: 'modifyPowerToughness', power: ones, toughness: ones },
      })
    }
    for (const kw of keywords) {
      pushContinuous(ctx, {
        sourceCardId: live.card.id,
        controllerSeatId: ctx.stackObject.controllerSeatId,
        targetCardId: live.card.id,
        targetBattlefieldExits: live.card.battlefieldExits ?? 0,
        layer: 'ability',
        duration: 'untilEndOfTurn',
        createdTurnNumber: ctx.turnState.turnNumber,
        operation: { type: 'addKeyword', keyword: kw },
      })
    }
    return undefined
  },
  describe: () => 'apply Celebr-8000 die roll results (+1/+1 per 1, keywords, double strike on doubles)',
})

// ============================================================================
// #43 Songcrafter Mage: Target instant or sorcery card in your graveyard gains
//     harmonize until end of turn. Its harmonize cost is equal to its mana cost.
// ============================================================================
const p65aGrantHarmonizeEot = defineOp({
  op: 'p65aGrantHarmonizeEot',
  fields: { card: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const cardId = step.card === 'targetCard' ? ctx.stackObject.targetCardId : step.card
    const gyCard = (seat.graveyardCards ?? []).find((c) => c.id === cardId)
    if (!gyCard) return undefined
    const spell = getCardSpell(gyCard)
    const rawCost = spell?.manaCost ?? spell?.cost?.mana ?? { generic: Number.isSafeInteger(gyCard.cmc) ? gyCard.cmc : 0 }
    gyCard.grantedHarmonizeUntilTurnNumber = ctx.turnState.turnNumber ?? 1
    gyCard.grantedHarmonizeManaCost = structuredClone(rawCost)
    return undefined
  },
})

const p65dGrantChosenPermanentIndestructible = defineOp({
  op: 'p65dGrantChosenPermanentIndestructible',
  fields: {},
  execute(ctx) {
    const live = findBattlefieldCard(ctx.seats, ctx.stackObject?.sourceCardId)?.card
    const lki = getSourceLki(ctx)
    const chosenId = lki?.card?.chosenPermanentCardId ?? live?.chosenPermanentCardId ?? ctx.stackObject?.cardSnapshot?.chosenPermanentCardId
    const chosenExits = lki?.card?.chosenPermanentExits ?? live?.chosenPermanentExits ?? ctx.stackObject?.cardSnapshot?.chosenPermanentExits
    if (typeof chosenId !== 'string') return undefined
    const found = findBattlefieldCard(ctx.seats, chosenId)
    if (!found) return undefined
    if (Number.isSafeInteger(chosenExits) && (found.card.battlefieldExits ?? 0) !== chosenExits) return undefined
    const ts = ctx.turnState.nextEffectTimestamp ?? 1
    ctx.turnState.nextEffectTimestamp = ts + 1
    getRuntimeArray(ctx.turnState, 'continuousEffects').push({
      id: randomUUID(),
      sourceCardId: ctx.stackObject.sourceCardId,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      targetCardId: found.card.id,
      targetBattlefieldExits: found.card.battlefieldExits ?? 0,
      layer: 'ability',
      operation: { type: 'addKeyword', keyword: 'Indestructible' },
      duration: 'untilEndOfTurn',
      timestamp: ts,
    })
    return undefined
  },
  describe: () => 'the chosen creature gains indestructible until end of turn (LKI-safe)',
})

// ============================================================================
// #61 Quicksilver Elemental:
//     This creature gains all activated abilities of target creature until end of turn.
// ============================================================================
const p65eQuicksilverGainAbilities = defineOp({
  op: 'p65eQuicksilverGainAbilities',
  fields: { targetCard: string({ maxLength: 80 }) },
  execute(ctx, step) {
    const sourceEntry = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const targetEntry = findBattlefieldCard(ctx.seats, step.targetCard)
    if (!sourceEntry || !targetEntry) return undefined
    const targetAbilities = getCardActivatedAbilities(targetEntry.card, ctx.seats, { turnState: ctx.turnState }) ?? []
    const battlefieldAbilities = targetAbilities.filter((ab) => {
      const z = ab?.restrictions?.zone ?? ab?.activationZone
      return !z || z === 'battlefield'
    })
    if (battlefieldAbilities.length > 0) {
      recordQuicksilverAbilities(ctx.turnState, sourceEntry.card, battlefieldAbilities)
    }
    return undefined
  },
  describe: () => 'grant all activated abilities of target creature until end of turn',
})

// ============================================================================
// #30 Soulfire Grand Master:
//     The next time you cast an instant or sorcery spell from your hand this turn,
//     put that card into your hand instead of into your graveyard as it resolves.
// ============================================================================
const p65eSoulfireGrant = defineOp({
  op: 'p65eSoulfireGrant',
  fields: {},
  execute(ctx) {
    grantSoulfireNextSpellToHand(ctx.turnState, ctx.stackObject.controllerSeatId)
    return undefined
  },
  describe: () => 'grant next instant/sorcery from hand return-to-hand on resolve',
})

// ---------------------------------------------------------------------------
// 3. #6 Deadpool, Trading Card: indefinite text-box exchange as enters (CR 612.5)
// ---------------------------------------------------------------------------
const p65fDeadpoolExchangeTextBoxes = defineOp({
  op: 'p65fDeadpoolExchangeTextBoxes',
  fields: {
    otherFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const sourceCard = liveSourceEntry(ctx)?.card ?? (ctx.stackObject?.kind === 'spell' ? ctx.stackObject.cardSnapshot : null)
    const [otherId] = readBoundCardIds(ctx, step.otherFrom)
    if (!sourceCard || !otherId || otherId === sourceCard.id) return undefined
    const other = findBattlefieldCard(ctx.seats, otherId)
    if (!other) return undefined
    const deadpoolSnap = captureTextBoxSnapshot(sourceCard, ctx.seats)
    const otherSnap = captureTextBoxSnapshot(other.card, ctx.seats)
    sourceCard.textBoxExchange = {
      sourceCardId: sourceCard.id,
      sourceExits: sourceCard.battlefieldExits ?? 0,
      targetExits: sourceCard.battlefieldExits ?? 0,
      indefinite: true,
      snapshot: otherSnap,
    }
    other.card.textBoxExchange = {
      sourceCardId: sourceCard.id,
      sourceExits: sourceCard.battlefieldExits ?? 0,
      targetExits: other.card.battlefieldExits ?? 0,
      indefinite: true,
      snapshot: deadpoolSnap,
    }
    ctx.events.push({
      type: 'text-boxes-exchanged',
      sourceCardId: sourceCard.id,
      cardIds: [sourceCard.id, other.card.id],
      indefinite: true,
    })
    return undefined
  },
  describe: () => 'exchange text boxes with another creature indefinitely',
})

export const ABILITIES_GRANTS_TEXT_OPS = [
  exchangeTextBoxes,
  grantEncoreUntilEndOfTurn,
  grantInheritedActivatedUntilEot,
  grantStaticEffect,
  p64aCherishedHatchling,
  p64aGrantElementalExpressionist,
  p64aGrantHellishRebuke,
  p64dAutumnWillowShroudBypass,
  p64dConcertedEffort,
  p64fCelebr8000Apply,
  p65aGrantHarmonizeEot,
  p65dGrantChosenPermanentIndestructible,
  p65eQuicksilverGainAbilities,
  p65eSoulfireGrant,
  p65fDeadpoolExchangeTextBoxes,
]
