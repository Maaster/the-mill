// Synthetic continuous effects for Stickers in the layer system (CR 123.6-123.8):
// - Layer 3 (30): Name stickers (timestamp order with text-changing effects)
// - Layer 6 (60): Ability stickers (keywords, keywordValues/Costs, granted specs)
// - Layer 7b (71): Power/Toughness stickers (timestamp order on creatures & off-bf Vehicles)
// - Layer 7c (72): Conditional P&T boosts from ability stickers (Threshold, Hellbent)

import { noteKeywordInstance } from './keyword-counters.mjs'
import {
  applyNameStickersToName,
  getAbilityStickerSpecsForCard,
  getCardStickers,
} from './stickers.mjs'

function countControllerGraveyard(ctx) {
  const seat = ctx.battlefieldController ?? ctx.cardController
  return Array.isArray(seat?.graveyardCards) ? seat.graveyardCards.length : 0
}

function countControllerHand(ctx) {
  const seat = ctx.battlefieldController ?? ctx.cardController
  return Array.isArray(seat?.handCards) ? seat.handCards.length : 0
}

function countControllerArtifacts(ctx) {
  const seat = ctx.battlefieldController ?? ctx.cardController
  if (!Array.isArray(seat?.battlefieldCards)) return 0
  const effects = ctx.continuousEffects ?? ctx.turnState?.continuousEffects ?? []
  const typeEffects = effects.filter((e) => !e?.layer || ['copy', 'text', 'type'].includes(e.layer) || (typeof e.layer === 'number' && e.layer <= 45))
  return seat.battlefieldCards.filter((perm) => {
    if (perm.id === ctx.card?.id && ctx.derived) {
      return /\bArtifact\b/i.test(ctx.derived.typeLine ?? perm.type_line ?? '')
    }
    const ch = typeof ctx.deriveCardCharacteristics === 'function'
      ? ctx.deriveCardCharacteristics(perm, typeEffects, ctx.seats, ctx.turnState)
      : null
    return /\bArtifact\b/i.test(ch?.typeLine ?? perm.type_line ?? '')
  }).length
}

export function buildStickerLayerEffects(card, seats, cardHasRule) {
  if (!card || typeof card !== 'object') return []
  const effects = []

  // Layer 3: Name stickers directly on this card (CR 123.6c)
  for (const sticker of getCardStickers(card, 'name')) {
    effects.push({
      __stickerEffect: true,
      layer: 30,
      timestamp: sticker.timestamp ?? 1,
      stickerKind: 'name',
      sticker,
    })
  }

  // Layer 6 (+ Layer 7c for Threshold/Hellbent): Ability stickers on this card or shared via Pin Collection / Clandestine Chameleon
  const abilitySpecs = getAbilityStickerSpecsForCard(card, seats, { includeSharedSources: true, cardHasRule })
  for (const entry of abilitySpecs) {
    effects.push({
      __stickerEffect: true,
      layer: 60,
      timestamp: entry.timestamp ?? 1,
      stickerKind: 'ability',
      entry,
    })
    if (entry.spec.thresholdBoost || entry.spec.hellbentBoost) {
      effects.push({
        __stickerEffect: true,
        layer: 72,
        timestamp: entry.timestamp ?? 1,
        stickerKind: 'abilityPtBoost',
        entry,
      })
    }
  }

  // Layer 7b: P&T stickers directly on this card (CR 123.8) or shared via Solaflora (#407)
  const ptSources = [{ src: card, sharedRequireCreature: false }]
  if (Array.isArray(seats) && typeof cardHasRule === 'function') {
    const controllerSeat = seats.find((s) => (s.battlefieldCards ?? []).some((p) => p.id === card.id))
    for (const perm of controllerSeat?.battlefieldCards ?? []) {
      if (perm.id !== card.id && Array.isArray(perm.stickers) && perm.stickers.length > 0 && cardHasRule(perm, 'shareAttachmentsCountersStickers') === true) {
        ptSources.push({ src: perm, sharedRequireCreature: true })
      }
    }
  }
  for (const { src, sharedRequireCreature } of ptSources) {
    for (const sticker of getCardStickers(src, 'pt')) {
      if (Number.isSafeInteger(sticker.power) && Number.isSafeInteger(sticker.toughness)) {
        effects.push({
          __stickerEffect: true,
          layer: 71,
          timestamp: sticker.timestamp ?? 1,
          stickerKind: 'pt',
          sticker,
          ...(sharedRequireCreature ? { sharedRequireCreature: true } : {}),
        })
      }
    }
  }

  return effects
}

export function applyStickerLayerEffect(ctx, effect, isCreatureFn) {
  const { derived, card } = ctx
  if (!derived) return

  if (effect.stickerKind === 'name') {
    const baseName = derived.name ?? card?.name ?? ''
    derived.name = applyNameStickersToName(baseName, [effect.sticker])
    return
  }

  if (effect.stickerKind === 'ability') {
    const { spec, placed, timestamp, sharedRequireCreature } = effect.entry
    if (sharedRequireCreature === true && typeof isCreatureFn === 'function' && !isCreatureFn(card, derived)) return
    // Respect earlier/later removeAllAbilities in Layer 6
    if (derived.abilitiesRemoved === true && (derived.abilitiesRemovedAt ?? 0) > timestamp) return

    if (!Array.isArray(derived.stickerAbilitySpecs)) derived.stickerAbilitySpecs = []
    derived.stickerAbilitySpecs.push(effect.entry)

    const addKw = (kw) => {
      if (ctx.blockAllKeywordGains || ctx.keywordsThatCannotBeGained?.has(kw.toLowerCase())) return
      if (!derived.keywords.some((existing) => typeof existing === 'string' && existing.toLowerCase() === kw.toLowerCase())) {
        derived.keywords.push(kw)
      }
      noteKeywordInstance(derived, kw)
    }

    if (Array.isArray(spec.keywords)) {
      for (const kw of spec.keywords) addKw(kw)
    }
    if (spec.keywordValues && typeof spec.keywordValues === 'object') {
      derived.keywordValues = { ...(derived.keywordValues ?? {}), ...spec.keywordValues }
    }
    if (spec.keywordCosts && typeof spec.keywordCosts === 'object') {
      derived.keywordCosts = { ...(derived.keywordCosts ?? {}), ...spec.keywordCosts }
    }
    if (spec.mustBeBlocked === true) {
      derived.mustBeBlocked = true
    }
    if (spec.thresholdBoost && countControllerGraveyard(ctx) >= 7) {
      for (const kw of spec.thresholdBoost.keywords ?? []) addKw(kw)
    }
    if (Array.isArray(spec.metalcraftKeywords) && countControllerArtifacts(ctx) >= 3) {
      for (const kw of spec.metalcraftKeywords) addKw(kw)
    }
    // Keep track of placed sticker id for UI/inspection
    if (!Array.isArray(derived.activeAbilityStickerIds)) derived.activeAbilityStickerIds = []
    derived.activeAbilityStickerIds.push(placed.id)
    return
  }

  if (effect.stickerKind === 'abilityPtBoost') {
    if (!isCreatureFn(card, derived)) return
    const { spec } = effect.entry
    let dp = 0
    let dt = 0
    if (spec.thresholdBoost && countControllerGraveyard(ctx) >= 7) {
      dp += spec.thresholdBoost.power ?? 0
      dt += spec.thresholdBoost.toughness ?? 0
    }
    if (spec.hellbentBoost && countControllerHand(ctx) === 0) {
      dp += spec.hellbentBoost.power ?? 0
      dt += spec.hellbentBoost.toughness ?? 0
    }
    if (dp !== 0 && Number.isSafeInteger(derived.power)) derived.power += dp
    if (dt !== 0 && Number.isSafeInteger(derived.toughness)) derived.toughness += dt
    return
  }

  if (effect.stickerKind === 'pt') {
    const isCreat = isCreatureFn(card, derived)
    const isOffBfVehicle = effect.sharedRequireCreature !== true
      && !ctx.battlefieldController
      && /\bVehicle\b/i.test(derived.typeLine ?? card?.type_line ?? '')
    if (!isCreat && !isOffBfVehicle) return
    derived.basePower = effect.sticker.power
    derived.power = effect.sticker.power
    derived.baseToughness = effect.sticker.toughness
    derived.toughness = effect.sticker.toughness
  }
}
