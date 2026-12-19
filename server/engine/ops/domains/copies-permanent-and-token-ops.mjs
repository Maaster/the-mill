// Comprehensive Rules domain effect operations: copies-permanent-spell.

import {
  getCardActivatedAbilityDefinition,
  getCardLandRulesDefinitions,
  getCardRuleDefinition,
  getCardRuleStatics,
  getCardSpellDefinition,
  getCardTriggers,
} from '../../../card-rules.mjs'
import { addCopyLayer, getSculptingSteelOriginalCharacteristics, SCULPTING_STEEL_COPY_FIELDS } from '../../../card-rules/card-copy.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import {
  becomeCopyUntilEndOfTurnForRules,
  copyCreatureTokenForRules,
  createCardCopyTokenForRules,
  findAvailableBattlefieldPosition,
} from '../../../rules-permanents.mjs'
import { copySpellForRules, copyStackObjectForRules } from '../../../rules-stack/rules-stack-copies.mjs'
import { getRuntimeArray } from '../../../rules-state.mjs'
import { isLegalTarget } from '../../../rules-targeting.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { triggeredAbility } from '../../ability-builders.mjs'
import { normalizeTrigger } from '../../card-definition.mjs'
import { upFaceValues } from '../../copy-exceptions.mjs'
import { createDelayedTrigger, createReflexiveTrigger } from '../../delayed.mjs'
import { NONBASIC_LAND_TYPES } from '../../domains/combat-statics.mjs'
import { getTeammateSeats } from '../../domains/mana-rules.mjs'
import { isExiledWithEarlierObject } from '../../exile-and-escape-helpers.mjs'
import { BINDING_NAME, liveSourceEntry, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { readFirstCardId } from './op-context-helpers.mjs'
import { pushContinuous } from './op-continuous-helpers.mjs'
import { applyExtraExceptionsToToken, findCardAnywhere } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function advanceBenthic(ctx, controller, oppIds, oppIndex, chosenIds) {
  while (oppIndex < oppIds.length) {
    const opp = ctx.seats.find((s) => s.id === oppIds[oppIndex] && !s.isEliminated)
    const creatures = (opp?.battlefieldCards ?? []).filter((c) => {
      const chars = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return isCreature(c, chars)
    })
    if (creatures.length === 0) {
      oppIndex += 1
      continue
    }
    if (creatures.length === 1) {
      chosenIds = [...chosenIds, creatures[0].id]
      oppIndex += 1
      continue
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: `Choose a creature Seat ${opp.id} controls for Benthic Anomaly.`,
        options: creatures.map((c) => ({ value: c.id, label: c.name })),
      },
      state: { phase: 'pickOpp', oppIds, oppIndex, chosenIds },
    }
  }
  if (chosenIds.length === 0) return undefined
  if (chosenIds.length === 1) return finishBenthic(ctx, controller, chosenIds, chosenIds[0])
  const entries = chosenIds.map((id) => findBattlefieldCard(ctx.seats, id)).filter(Boolean)
  if (entries.length === 0) return undefined
  if (entries.length === 1) return finishBenthic(ctx, controller, chosenIds, entries[0].card.id)
  return {
    decision: {
      type: 'chooseOption',
      chooserSeatId: controller.id,
      prompt: 'Choose which of those creatures to copy for Benthic Anomaly.',
      options: entries.map((e) => ({ value: e.card.id, label: e.card.name })),
    },
    state: { phase: 'pickCopy', chosenIds },
  }
}

function finishBenthic(ctx, controller, chosenIds, copyCardId) {
  let totalPower = 0
  let totalToughness = 0
  let templateEntry = null
  for (const id of chosenIds) {
    const entry = findBattlefieldCard(ctx.seats, id)
    if (!entry) continue
    const chars = deriveCardCharacteristics(entry.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    totalPower += Number.isFinite(chars?.power) ? chars.power : (Number(entry.card.power) || 0)
    totalToughness += Number.isFinite(chars?.toughness) ? chars.toughness : (Number(entry.card.toughness) || 0)
    if (id === copyCardId) templateEntry = entry
  }
  if (!templateEntry) templateEntry = findBattlefieldCard(ctx.seats, chosenIds[0])
  if (!templateEntry) return undefined
  const isLegendary = /\bLegendary\b/i.test(String(templateEntry.card.type_line ?? ''))
  const token = createCardCopyTokenForRules(ctx.seats, ctx.turnState, controller, templateEntry.card, {
    power: Math.max(0, totalPower),
    toughness: Math.max(0, totalToughness),
    colors: [],
    setCardTypes: ['Creature'],
    setSubtypes: ['Eldrazi'],
  }, ctx.events)
  if (token) {
    token.colors = []
    token.type_line = `Token ${isLegendary ? 'Legendary ' : ''}Creature — Eldrazi`
    token.power = String(Math.max(0, totalPower))
    token.toughness = String(Math.max(0, totalToughness))
  }
  return undefined
}

function readBoundSeatId(ctx, bindingName) {
  if (typeof bindingName !== 'string') return null
  const raw = ctx.bindings?.[bindingName]
  const first = Array.isArray(raw) ? raw[0] : raw
  return Number.isSafeInteger(first?.seatId) ? first.seatId : null
}

// ---------------------------------------------------------------------------
// 5. applyAttachedCopy (Metamorphic Alteration & Dinosaur Headdress)
// ---------------------------------------------------------------------------
export const applyAttachedCopy = defineOp({
  op: 'applyAttachedCopy',
  fields: {
    chosenCardFrom: optional(BINDING_NAME),
    anyZone: optional(literal('battlefield', 'exile', 'any')),
  },
  execute(ctx, step) {
    const sourceEntry = liveSourceEntry(ctx)
    if (!sourceEntry) return undefined
    const source = sourceEntry.card
    const bound = step.chosenCardFrom ? ctx.bindings?.[step.chosenCardFrom] : null
    const chosenId = (Array.isArray(bound) ? bound[0] : bound)?.cardId ?? source.chosenCopyCardId
    if (typeof chosenId !== 'string') return undefined
    source.chosenCopyCardId = chosenId

    const findCard = (id) => {
      const bf = findBattlefieldCard(ctx.seats, id)?.card
      if (bf) return bf
      if (step.anyZone === 'exile' || step.anyZone === 'any') {
        return ctx.seats.flatMap((s) => [...(s.exileCards ?? []), ...(s.graveyardCards ?? [])]).find((c) => c.id === id) ?? null
      }
      return null
    }
    const template = findCard(chosenId)
    if (!template) return undefined
    // Snapshot the template values so if it later leaves the battlefield, the copy still reflects it.
    source.chosenCopyTemplate = structuredClone(template)

    const attachedId = source.attachedToCardId
    if (typeof attachedId !== 'string') return undefined
    const hostEntry = findBattlefieldCard(ctx.seats, attachedId)
    if (!hostEntry) return undefined
    const host = hostEntry.card
    if (host.id === template.id) return undefined

    const up = upFaceValues(template)
    const rule = getCardRuleDefinition(template)
    const statics = getCardRuleStatics(template)
    const activated = getCardActivatedAbilityDefinition(template, ctx.seats, { includeSuppressed: true })?.activatedAbilities ?? []
    const land = getCardLandRulesDefinitions(template)
    const copiedExceptions = (template.copiedTriggeredAbilities ?? []).filter((t) => t.granted !== true)
    if (template.isTransformed === true) copiedExceptions.push(...getCardTriggers(template))

    addCopyLayer(host, {
      whileAttachedByCardId: source.id,
      sourceExits: Number.isSafeInteger(source.battlefieldExits) ? source.battlefieldExits : 0,
    }, () => {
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
      const triggers = [...granted, ...copiedExceptions].map((t) => structuredClone(t))
      if (triggers.length > 0) host.copiedTriggeredAbilities = triggers
      else delete host.copiedTriggeredAbilities
      host.sculptingSteelCopied = true
    })
    ctx.events.push({ type: 'permanent-copied', cardId: host.id, targetCardId: template.id, seatId: hostEntry.seat.id, cardName: host.name })
    return undefined
  },
  describe: () => 'make attached creature a copy of the chosen creature or card',
})

export const becomeCopyOfAnyZoneCard = defineOp({
  op: 'becomeCopyOfAnyZoneCard',
  fields: {
    target: OBJECT_SET,
    copyFrom: BINDING_NAME,
    duration: optional(literal('untilEndOfTurn', 'permanent')),
    addKeywords: optional(arrayOf(string({ maxLength: 40 }), { maxLength: 8 })),
    requireArtifactOrCreature: optional(boolean()),
  },
  execute(ctx, step) {
    const [targetEntry] = resolveObjects(ctx, step.target)
    if (!targetEntry) return undefined
    const bound = ctx.bindings?.[step.copyFrom]
    const first = Array.isArray(bound) ? bound[0] : bound
    const templateId = typeof first === 'string' ? first : first?.cardId ?? first?.value
    const template = findCardAnywhere(ctx, templateId)
    if (!template) return undefined
    if (step.requireArtifactOrCreature === true
      && !/\b(?:Artifact|Creature)\b/i.test(String(template.type_line ?? '').split('//', 1)[0])) {
      return undefined
    }

    const host = targetEntry.card
    const up = upFaceValues(template)
    const rule = getCardRuleDefinition(template)
    const statics = getCardRuleStatics(template)
    const activated = getCardActivatedAbilityDefinition(template, ctx.seats, { includeSuppressed: true })?.activatedAbilities ?? []
    const land = getCardLandRulesDefinitions(template)
    const triggers = getCardTriggers(template)

    const layerMeta = step.duration === 'permanent'
      ? {}
      : { untilTurnNumber: ctx.turnState.turnNumber }

    addCopyLayer(host, layerMeta, () => {
      if (host.sculptingSteelCopied !== true || !host.sculptingSteelOriginalCharacteristics) {
        host.sculptingSteelOriginalCharacteristics = getSculptingSteelOriginalCharacteristics(host)
        host.becameCopyOriginalTriggers = Object.hasOwn(host, 'copiedTriggeredAbilities')
          ? structuredClone(host.copiedTriggeredAbilities) : null
      }
      for (const field of SCULPTING_STEEL_COPY_FIELDS) {
        if (Object.hasOwn(up, field)) host[field] = structuredClone(up[field])
        else delete host[field]
      }
      if (Array.isArray(step.addKeywords) && step.addKeywords.length > 0) {
        const kws = Array.isArray(host.keywords) ? [...host.keywords] : []
        for (const kw of step.addKeywords) {
          if (!kws.some((k) => typeof k === 'string' && k.toLocaleLowerCase('en') === kw.toLocaleLowerCase('en'))) {
            kws.push(kw)
          }
        }
        host.keywords = kws
      }
      host.copiedActivatedAbilities = structuredClone(activated)
      if (rule) host.copiedCardRuleDefinition = structuredClone(rule)
      else delete host.copiedCardRuleDefinition
      host.copiedCardRuleStatics = statics
      if (Array.isArray(land) && land.some(Boolean)) host.copiedCardLandRulesDefinitions = land
      else delete host.copiedCardLandRulesDefinitions
      const granted = (host.copiedTriggeredAbilities ?? []).filter((t) => t.granted === true)
      const combined = [...granted, ...triggers].map((t) => structuredClone(t))
      if (combined.length > 0) host.copiedTriggeredAbilities = combined
      else delete host.copiedTriggeredAbilities
      host.sculptingSteelCopied = true
    })
    ctx.events.push({
      type: 'permanent-copied',
      cardId: host.id,
      targetCardId: template.id,
      seatId: targetEntry.seat.id,
      cardName: host.name,
    })
    return undefined
  },
  describe: () => 'make target permanent become a copy of a chosen card',
})

// ---------------------------------------------------------------------------
// 22. Baron Helmut Zemo: copy exiled cards and cast up to N copies for free
// ---------------------------------------------------------------------------
export const copyAndCastUpToFree = defineOp({
  op: 'copyAndCastUpToFree',
  decides: true,
  fields: {
    maxCasts: integer({ min: 1, max: 10 }),
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const state = resume.state ?? {
      remainingIds: [...(ctx.stackObject?.boastExiledCardIds ?? [])],
      castCount: 0,
    }
    if (resume.state && resume.answer?.value && resume.answer.value !== '__done__') {
      const pickedId = resume.answer.value
      state.remainingIds = state.remainingIds.filter((id) => id !== pickedId)
      const exiled = (controller.exileCards ?? []).find((c) => c.id === pickedId)
      if (exiled) {
        state.castCount += 1
        const copySnap = { ...structuredClone(exiled), id: randomUUID(), isToken: /\b(?:Creature|Artifact|Enchantment|Planeswalker|Battle)\b/i.test(exiled.type_line ?? '') }
        const tl = String(exiled.type_line ?? '').split('—', 1)[0]
        const permType = /\bCreature\b/i.test(tl) ? 'creature'
          : /\bPlaneswalker\b/i.test(tl) ? 'planeswalker'
            : /\bArtifact\b/i.test(tl) ? 'artifact'
              : /\bEnchantment\b/i.test(tl) ? 'enchantment'
                : /\bBattle\b/i.test(tl) ? 'battle' : undefined
        const spellDef = getCardRuleDefinition(exiled)
        const rawSpell = spellDef?.spell ?? spellDef?.permanentSpell
        const instructions = Array.isArray(rawSpell?.instructions) ? structuredClone(rawSpell.instructions) : []
        const stackItem = {
          id: randomUUID(),
          kind: 'spell',
          spellCopy: true,
          controllerSeatId: controller.id,
          ownerSeatId: controller.id,
          sourceCardId: copySnap.id,
          sourceZone: 'exile',
          cardSnapshot: copySnap,
          freeCast: true,
          ...(permType ? { permanentType: permType } : {}),
          instructions,
        }
        ctx.turnState.stack ??= []
        ctx.turnState.stack.push(stackItem)
        ctx.events.push({
          type: 'spell-cast',
          seatId: controller.id,
          cardId: copySnap.id,
          cardName: copySnap.name,
          typeLine: copySnap.type_line ?? '',
          fromZone: 'exile',
          stackObjectId: stackItem.id,
          spellCopy: true,
        })
      }
    } else if (resume.answer?.value === '__done__') {
      return undefined
    }
    if (state.castCount >= step.maxCasts) return undefined
    const available = state.remainingIds
      .map((id) => (controller.exileCards ?? []).find((c) => c.id === id))
      .filter((c) => c && !/\bLand\b/i.test((c.type_line ?? '').split('—', 1)[0]))
    if (available.length === 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: `Cast up to ${step.maxCasts - state.castCount} more copy(ies) without paying mana costs.`,
        options: [
          ...available.map((c) => ({ value: c.id, label: c.name })),
          { value: '__done__', label: 'Done' },
        ],
      },
      state: { remainingIds: available.map((c) => c.id), castCount: state.castCount },
    }
  },
  describe: () => 'copy exiled cards and cast up to N copies without paying their mana costs',
})

// ---------------------------------------------------------------------------
// 7. Finale of Promise (#30): copy each spell cast from bound offerCast results
// ---------------------------------------------------------------------------
export const copyCastSpellsFromBinding = defineOp({
  op: 'copyCastSpellsFromBinding',
  fields: {
    cardsFrom: BINDING_NAME,
    count: integer({ min: 1, max: 10 }),
    chooseNewTargets: optional(literal(true)),
  },
  execute(ctx, step) {
    const entries = [ctx.bindings[step.cardsFrom]].flat().filter(Boolean)
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    for (const entry of entries) {
      const stackObj = [...stack].reverse().find((item) => item.kind === 'spell' && item.sourceCardId === entry.cardId)
      if (!stackObj) continue
      const err = copySpellForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        sourceStackObjectId: stackObj.id,
        count: step.count,
        ...(step.chooseNewTargets === true ? { chooseNewTargets: true } : {}),
      }, ctx.events)
      if (err) return err
    }
    return undefined
  },
  describe: () => 'copy spells cast by an effect',
})

// ---------------------------------------------------------------------------
// 24. copySpellAndBothGainWither (Spinerock Tyrant)
// ---------------------------------------------------------------------------
export const copySpellAndBothGainWither = defineOp({
  op: 'copySpellAndBothGainWither',
  fields: {
    stackObject: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const stack = ctx.turnState.stack ?? []
    const orig = stack.find((item) => item.id === step.stackObject && item.kind === 'spell')
    if (!orig) return undefined
    orig.gainedKeywords = [...new Set([...(orig.gainedKeywords ?? []), 'Wither'])]
    const beforeIds = new Set(stack.map((item) => item.id))
    const err = copyStackObjectForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
      sourceStackObjectSnapshot: structuredClone(orig),
      mayChooseNewTargets: true,
    }, ctx.events)
    if (typeof err === 'string') return err
    for (const item of ctx.turnState.stack ?? []) {
      if (!beforeIds.has(item.id)) {
        item.gainedKeywords = [...new Set([...(item.gainedKeywords ?? []), 'Wither'])]
      }
    }
    return undefined
  },
  describe: () => 'copy a spell and grant wither to both the original and the copy',
})

// ============================================================================
// 8. Imperial Mask (#6): Each teammate creates a token copy of source enchantment
// ============================================================================
export const createTeammateTokenCopies = defineOp({
  op: 'createTeammateTokenCopies',
  fields: {},
  execute(ctx) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!source) return undefined
    const teammates = getTeammateSeats(ctx.seats, ctx.stackObject.controllerSeatId)
    for (const mate of teammates) {
      copyCreatureTokenForRules(ctx.seats, ctx.turnState, { ...ctx.stackObject, controllerSeatId: mate.id }, {
        targetCardId: source.card.id,
        anyPermanent: true,
        targetController: 'any',
      }, ctx.events)
    }
    return undefined
  },
  describe: () => 'each teammate creates a token copy of this permanent',
})

// #36 Daretti, Ingenious Iconoclast -6: Create N token copies of target artifact on battlefield or artifact card in graveyard.
export const darettiCreateCopies = defineOp({
  op: 'darettiCreateCopies',
  fields: {
    card: string({ maxLength: 64 }),
    count: integer({ min: 1, max: 10 }),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const template = findBattlefieldCard(ctx.seats, step.card)?.card
      ?? ctx.seats.flatMap((s) => s.graveyardCards ?? []).find((c) => c.id === step.card)
    if (!template) return undefined
    for (let i = 0; i < step.count; i += 1) {
      createCardCopyTokenForRules(ctx.seats, ctx.turnState, controller, template, {}, ctx.events)
    }
    return undefined
  },
  describe: () => 'create token copies of artifact on battlefield or in graveyard',
})

// ---------------------------------------------------------------------------
// 25. hauntingImitationResolve (Haunting Imitation)
// ---------------------------------------------------------------------------
export const hauntingImitationResolve = defineOp({
  op: 'hauntingImitationResolve',
  fields: {
    bindCount: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    let revealedCreatures = 0
    for (const seat of ctx.seats) {
      if (seat.isEliminated || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) continue
      const top = seat.mainDeck[seat.mainDeck.length - 1]
      const isCreat = /\bCreature\b/i.test(String(top.type_line ?? '').split('//', 1)[0])
      if (!isCreat) continue
      revealedCreatures += 1
      const token = createCardCopyTokenForRules(ctx.seats, ctx.turnState, controller, top, {}, ctx.events)
      if (token && typeof token === 'object') {
        applyExtraExceptionsToToken(token, {
          setPower: 1,
          setToughness: 1,
          addSubtypes: ['Spirit'],
          addKeywords: ['Flying'],
        })
      }
    }
    if (step.bindCount) ctx.bindings[step.bindCount] = { amount: revealedCreatures }
    return undefined
  },
  describe: () => 'each player reveals top card; create 1/1 flying Spirit token copies of revealed creatures',
})

// ---------------------------------------------------------------------------
// 17. Hofri Ghostforge: exile dying creature; if exiled, create token copy
//     that is also a Spirit and returns the exiled card to owner's graveyard on LTB.
// ---------------------------------------------------------------------------
export const hofriExileAndCopy = defineOp({
  op: 'hofriExileAndCopy',
  fields: {
    cardFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const cardId = readFirstCardId(ctx, step.cardFrom)
    if (!cardId) return undefined
    let owner = null
    let gyCard = null
    for (const s of ctx.seats) {
      const found = (s.graveyardCards ?? []).find((c) => c.id === cardId)
      if (found) { owner = s; gyCard = found; break }
    }
    if (!owner || !gyCard || gyCard.isToken === true) return undefined
    const moved = moveCardToExile(ctx.seats, {
      id: gyCard.id,
      sourceZone: 'graveyard',
      sourceSeatId: owner.id,
      targetSeatId: owner.id,
    })
    if (!moved.ok) return undefined
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: gyCard.id, cardName: gyCard.name })
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    // Build token copy of gyCard, adding Spirit subtype and linked LTB return-to-graveyard trigger!
    const pos = findAvailableBattlefieldPosition(controller)
    const tokenId = randomUUID()
    const baseTypeLine = gyCard.type_line ?? 'Creature'
    const hasSpirit = /\bSpirit\b/i.test(baseTypeLine)
    const typeLine = hasSpirit
      ? baseTypeLine
      : baseTypeLine.includes('—') ? `${baseTypeLine} Spirit` : `${baseTypeLine} — Spirit`
    const ltbTrigger = triggeredAbility({
      kind: 'triggered',
      trigger: 'selfLeavesBattlefield',
      effect: [{
        type: 'effectProgram',
        label: 'When this token leaves the battlefield, return the exiled card to its owner\'s graveyard.',
        program: [{ op: 'returnHofriExiledToGraveyard', exiledCardId: gyCard.id }],
      }],
    })
    const ownRule = getCardRuleDefinition(gyCard)
    const ownStatics = getCardRuleStatics(gyCard)
    const ownActivated = getCardActivatedAbilityDefinition(gyCard, ctx.seats, { includeSuppressed: true })?.activatedAbilities ?? []
    const ownTriggers = getCardTriggers(gyCard)
    const ts = Number.isSafeInteger(ctx.turnState.nextEffectTimestamp) ? ctx.turnState.nextEffectTimestamp : 1
    ctx.turnState.nextEffectTimestamp = ts + 1
    const token = {
      id: tokenId,
      ownerSeatId: controller.id,
      name: gyCard.name,
      type_line: typeLine,
      mana_cost: gyCard.mana_cost,
      cmc: gyCard.cmc,
      power: gyCard.power,
      toughness: gyCard.toughness,
      colors: structuredClone(gyCard.colors ?? []),
      keywords: structuredClone(gyCard.keywords ?? []),
      keywordValues: structuredClone(gyCard.keywordValues ?? {}),
      oracle_text: gyCard.oracle_text ?? '',
      scryfall_uri: gyCard.scryfall_uri ?? `token://copy/${encodeURIComponent(gyCard.name)}`,
      imageUrl: gyCard.imageUrl ?? '/card-back.webp',
      isToken: true,
      rotation: 0,
      x: pos.x,
      y: pos.y,
      enteredTurnNumber: ctx.turnState.turnNumber,
      battlefieldTimestamp: ts,
      ...(ownRule ? { copiedCardRuleDefinition: structuredClone(ownRule) } : {}),
      ...(ownStatics.length > 0 ? { copiedCardRuleStatics: structuredClone(ownStatics) } : {}),
      ...(ownActivated.length > 0 ? { copiedActivatedAbilities: structuredClone(ownActivated) } : {}),
      copiedTriggeredAbilities: [...structuredClone(ownTriggers), ...ltbTrigger.map((t) => normalizeTrigger(structuredClone(t)))],
    }
    controller.battlefieldCards.push(token)
    ctx.events.push({
      type: 'permanent-entered',
      cardId: token.id,
      seatId: controller.id,
      cardName: token.name,
      scryfallUri: token.scryfall_uri,
    })
    ctx.events.push({
      type: 'token-created',
      seatId: controller.id,
      cardId: token.id,
      tokenName: token.name,
    })
    return undefined
  },
  describe: () => 'exile dying creature and create a Spirit token copy linked to it',
})

// #44 Ink-Treader Nephilim: copy the triggering instant or sorcery spell for each other creature it could target.
export const inkTreaderCopyForEachOtherCreature = defineOp({
  op: 'inkTreaderCopyForEachOtherCreature',
  fields: {},
  execute(ctx) {
    const sourceId = ctx.stackObject?.sourceCardId
    const triggeringId = ctx.stackObject?.triggerEventStackObjectId
      ?? (ctx.turnState.stack ?? []).findLast((item) => item.kind === 'spell' && (item.targets ?? []).some((t) => t.cardId === sourceId))?.id
    const original = (ctx.turnState.stack ?? []).find((item) => item.id === triggeringId && item.kind === 'spell')
    if (!original || !Array.isArray(original.targets) || original.targets.length === 0) return undefined
    const templateTarget = original.targets[0]
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const otherCreatures = ctx.seats.flatMap((seat) =>
      (seat.battlefieldCards ?? [])
        .filter((card) => card.id !== sourceId)
        .filter((card) => {
          const chars = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          if (!isCreature(card, chars)) return false
          return isLegalTarget(ctx.seats, ctx.turnState, { ...templateTarget, cardId: card.id }, controllerSeatId, original.cardSnapshot)
        }))
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    for (const creature of otherCreatures) {
      const copy = structuredClone(original)
      copy.id = randomUUID()
      copy.spellCopy = true
      copy.controllerSeatId = controllerSeatId
      copy.ownerSeatId = controllerSeatId
      copy.targets = original.targets.map((t) => ({ ...t, cardId: creature.id }))
      copy.instructions = JSON.parse(JSON.stringify(copy.instructions ?? []).replaceAll(sourceId, creature.id))
      stack.push(copy)
      ctx.events.push({
        type: 'spell-copied',
        seatId: controllerSeatId,
        sourceCardId: original.sourceCardId,
        stackObjectId: copy.id,
        cardName: copy.cardSnapshot?.name ?? 'Spell Copy',
        spellType: copy.cardSnapshot?.type_line ?? '',
      })
    }
    return undefined
  },
  describe: () => 'copy spell for each other creature it could target',
})

// ============================================================================
// 17. The Myriad Pools (#30): Target other permanent you control becomes a copy of cast spell until EOT
// ============================================================================
export const myriadPoolsBecomeCopy = defineOp({
  op: 'myriadPoolsBecomeCopy',
  fields: {
    objects: OBJECT_SET,
    stackObjectId: string({ maxLength: 64 }),
  },
  execute(ctx, step) {
    const spellObj = (ctx.turnState.stack ?? []).find((item) => item.id === step.stackObjectId)
      ?? (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === step.stackObjectId)?.stackObject
    const snap = spellObj?.cardSnapshot
    if (!snap) return undefined
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (seat.id !== ctx.stackObject.controllerSeatId || card.id === ctx.stackObject.sourceCardId) continue
      addCopyLayer(card, snap, { untilTurnNumber: ctx.turnState.turnNumber })
    }
    return undefined
  },
  describe: () => 'permanent becomes a copy of the cast permanent spell until end of turn',
})

// ---------------------------------------------------------------------------
// 7. Benthic Anomaly (#23): Choose a creature per opponent, create copy of one with summed P/T, colorless Eldrazi creature.
// ---------------------------------------------------------------------------
const p64aBenthicAnomalyCopy = defineOp({
  op: 'p64aBenthicAnomalyCopy',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume?.state) {
      const state = resume.state
      const chosenId = resume.answer?.value ?? resume.answer?.selectedValues?.[0]
      if (state.phase === 'pickCopy') {
        return finishBenthic(ctx, controller, state.chosenIds, chosenId)
      }
      const nextChosen = typeof chosenId === 'string' ? [...state.chosenIds, chosenId] : state.chosenIds
      return advanceBenthic(ctx, controller, state.oppIds, state.oppIndex + 1, nextChosen)
    }
    const oppIds = ctx.seats.filter((s) => s.id !== controller.id && !s.isEliminated).map((s) => s.id)
    return advanceBenthic(ctx, controller, oppIds, 0, [])
  },
})

// ---------------------------------------------------------------------------
// 8. Osgood, Operation Double (#24): Create a nonlegendary token copy of this spell on stack.
// ---------------------------------------------------------------------------
const p64aCreateNonlegendarySelfSpellCopyToken = defineOp({
  op: 'p64aCreateNonlegendarySelfSpellCopyToken',
  fields: {},
  execute(ctx) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const spellOnStack = (ctx.turnState.stack ?? []).find((s) => s.kind === 'spell' && s.sourceCardId === ctx.stackObject.sourceCardId)?.cardSnapshot
    const snap = spellOnStack ?? ctx.stackObject.cardSnapshot
    if (!controller || !snap) return undefined
    createCardCopyTokenForRules(ctx.seats, ctx.turnState, controller, snap, { removeSupertypes: ['Legendary'] }, ctx.events)
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 30. Echoing Assault (#80): Create 1/1 copy token of target creature, tapped and attacking bound defender, sacrifice next end step.
// ---------------------------------------------------------------------------
const p64aEchoingAssaultCopy = defineOp({
  op: 'p64aEchoingAssaultCopy',
  fields: {
    objects: OBJECT_SET,
    defenderFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const target = resolveObjects(ctx, step.objects)[0]
    if (!target) return undefined
    const defenderSeatId = readBoundSeatId(ctx, step.defenderFrom)
    const token = createCardCopyTokenForRules(ctx.seats, ctx.turnState, controller, target.card, {
      power: 1,
      toughness: 1,
    }, ctx.events)
    if (!token) return undefined
    token.power = '1'
    token.toughness = '1'
    token.rotation = 90
    if (Number.isSafeInteger(defenderSeatId)) {
      ctx.turnState.attackers ??= []
      ctx.turnState.attackers.push({ cardId: token.id, seatId: controller.id, defenderSeatId })
      ctx.events.push({
        type: 'permanent-entered',
        cardId: token.id,
        seatId: controller.id,
        enteredAttacking: true,
        defenderSeatId,
      })
    }
    createDelayedTrigger(ctx, {
      label: 'Echoing Assault: Sacrifice that token at the beginning of the next end step.',
      when: { events: ['turn-end-step-begins'] },
      program: [{ op: 'sacrifice', objects: { card: token.id } }],
    })
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 10. March from Velis Vel (#32): Choose a nonbasic land type. Each land you
//     control of that type becomes a copy of target creature you control until
//     end of turn and gains haste until end of turn.
// ---------------------------------------------------------------------------
const p64dMarchFromVelisVel = defineOp({
  op: 'p64dMarchFromVelisVel',
  decides: true,
  fields: { target: OBJECT_SET },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (!resume.answer) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'March from Velis Vel: Choose a nonbasic land type.',
          options: NONBASIC_LAND_TYPES.map((t) => ({ value: t, label: t })),
        },
        state: {},
      }
    }
    const chosenType = resume.answer.value
    const [targetCreature] = resolveObjects(ctx, step.target)
    if (!chosenType || !targetCreature) return undefined
    const subtypeRe = new RegExp(`\\b${chosenType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
    for (const perm of controller.battlefieldCards ?? []) {
      const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (!/\bLand\b/i.test(chars?.typeLine ?? perm.type_line ?? '')) continue
      const subtypePart = String(chars?.typeLine ?? perm.type_line ?? '').split(/\s+[—-]\s+/, 2)[1] ?? ''
      if (!subtypeRe.test(subtypePart)) continue
      becomeCopyUntilEndOfTurnForRules(ctx.seats, ctx.turnState, { ...ctx.stackObject, sourceCardId: perm.id }, {
        sourceCardId: perm.id,
        targetCardId: targetCreature.card.id,
      }, ctx.events)
      pushContinuous(ctx, {
        targetCardId: perm.id,
        sourceCardId: ctx.stackObject.sourceCardId,
        duration: 'untilEndOfTurn',
        layer: 'ability',
        operation: { type: 'addKeyword', keyword: 'Haste' },
      })
    }
    return undefined
  },
  describe: () => 'choose a nonbasic land type; each land you control of that type becomes a copy of target creature with haste until end of turn',
})

// ---------------------------------------------------------------------------
// 3. Elite Arcanist (#4): Copy linked exiled instant card, may cast free.
// ---------------------------------------------------------------------------
const p64eEliteArcanistCopyCast = defineOp({
  op: 'p64eEliteArcanistCopyCast',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    if (resume?.state) return undefined
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const srcId = ctx.stackObject.sourceCardId
    const srcLive = findBattlefieldCard(ctx.seats, srcId)
    const exits = srcLive?.card?.battlefieldExits ?? ctx.stackObject.cardSnapshot?.battlefieldExits ?? 0
    const exiled = ctx.seats.flatMap((s) => s.exileCards ?? []).find((c) =>
      c.exiledWithCardId === srcId && !isExiledWithEarlierObject(c, srcId, exits))
    if (!exiled) return undefined
    const copyCard = { ...structuredClone(exiled), id: randomUUID(), ownerSeatId: controller.id }
    const copyDef = getCardSpellDefinition(copyCard)
    return {
      decision: {
        type: 'castOffer',
        chooserSeatId: controller.id,
        sourceZone: 'effect',
        prompt: `Elite Arcanist: you may cast the copy of ${exiled.name} without paying its mana cost.`,
        options: [{
          id: copyCard.id,
          name: String(exiled.name ?? 'Card').slice(0, 200),
          seatId: controller.id,
          copy: true,
          free: true,
          spellCard: { ...copyCard, ...(copyDef ? { rulesSpell: copyDef } : {}) },
        }],
      },
      state: { done: true },
    }
  },
  describe: () => 'Elite Arcanist copy exiled instant and offer free cast',
})

// ---------------------------------------------------------------------------
// 27. Espers to Magicite (#54): Exile each opponent's graveyard; when you do,
//     choose up to one target creature card exiled this way; create token copy
//     except artifact losing all other card types.
// ---------------------------------------------------------------------------
const p64eEspersToMagicite = defineOp({
  op: 'p64eEspersToMagicite',
  fields: {},
  execute(ctx) {
    const controllerId = ctx.stackObject.controllerSeatId
    const exiledIds = []
    for (const opp of ctx.seats) {
      if (opp.isEliminated || opp.id === controllerId) continue
      const cards = [...(opp.graveyardCards ?? [])]
      for (const c of cards) {
        const res = moveCardToExile(ctx.seats, {
          id: c.id,
          sourceZone: 'graveyard',
          sourceSeatId: opp.id,
          targetSeatId: opp.id,
        })
        if (res.ok) exiledIds.push(c.id)
      }
    }
    if (exiledIds.length === 0) return undefined
    createReflexiveTrigger(ctx, {
      label: "Espers to Magicite: choose up to one target creature card exiled this way and create an artifact token copy of it.",
      program: [{ op: 'p64eCreateArtifactOnlyCopyTokenFromExile', exiledIds }],
    })
    return undefined
  },
  describe: () => "exile each opponent's graveyard and reflexive artifact-only copy token",
})

export const COPIES_PERMANENT_AND_TOKEN_OPS = [
  applyAttachedCopy,
  becomeCopyOfAnyZoneCard,
  copyAndCastUpToFree,
  copyCastSpellsFromBinding,
  copySpellAndBothGainWither,
  createTeammateTokenCopies,
  darettiCreateCopies,
  hauntingImitationResolve,
  hofriExileAndCopy,
  inkTreaderCopyForEachOtherCreature,
  myriadPoolsBecomeCopy,
  p64aBenthicAnomalyCopy,
  p64aCreateNonlegendarySelfSpellCopyToken,
  p64aEchoingAssaultCopy,
  p64dMarchFromVelisVel,
  p64eEliteArcanistCopyCast,
  p64eEspersToMagicite,
]
