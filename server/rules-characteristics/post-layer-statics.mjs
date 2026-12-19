import {
  getCriminalPastPowerBonus,
  isBloodSunActive,
} from '../engine/domains/ability-grants-and-emblems.mjs'
import {
  getCentaurStoredDiceBonus,
  getCommonCauseBonusCount,
  getSwirlTheMistsColorChanges,
  hasDeificationHexproof,
  hasShimmerPhasing,
} from '../engine/domains/choices-and-players.mjs'
import { applyP65fCreatureModifiers } from '../engine/domains/combat-and-damage-shields.mjs'
import {
  applyP65bCreatureModifiers,
  withBiotransferenceTypeLine,
} from '../engine/domains/cost-and-static-modifiers.mjs'
import {
  applyTextChangesToString,
  getOffBattlefieldStaticColors,
  getOffBattlefieldStaticCreatureTypes,
  withBasicSupertype,
} from '../engine/domains/layers-and-text.mjs'
import {
  applyIllusionaryTerrainToLand,
  getOffBattlefieldStaticLandSubtypes,
} from '../engine/domains/mana-rules.mjs'
import {
  applyOffBattlefieldCreatureCda,
  getRayamiMirroredKeywords,
  hasBludgeonBrawlActive,
  isBludgeonBrawlAffectedArtifact,
} from '../engine/domains/tokens-and-counters.mjs'
import {
  getDeathMaskDuplicantKeywords,
  getInspiringLeaderBonus,
} from '../engine/domains/trigger-and-counter-statics.mjs'
import { hasPutPlusOneCounterOnCardThisTurn } from '../engine/domains/turn-event-tracking.mjs'
import { applyP65eCharacteristics } from '../engine/domains/zone-statics-and-locks.mjs'
import { findBattlefieldCard, state } from './shared.mjs'

function makeHasBfRule(ctx) {
  const bfRuleStatics = ctx.battlefieldIndex?.ruleStatics ?? null
  return (rule) => bfRuleStatics === null || bfRuleStatics.has(rule)
}

function isSelfAbilityLost(ctx) {
  return ctx.derived?.abilitiesRemoved === true || ctx.derived?.rulesTextAbilitiesRemoved === true
}

function makeIsLostFn(ctx) {
  const { card, seats, turnState, abilityLoss } = ctx
  return (source) => {
    if (!source) return false
    if (source.id === card?.id) return isSelfAbilityLost(ctx)
    return abilityLoss(source, seats, turnState) !== null
  }
}

function makeCardHasRuleFn(ctx) {
  const { card, seats, turnState } = ctx
  const lookup = state.cardHasRuleLookup
  if (typeof lookup !== 'function') return null
  return (source, rule) => {
    if (!source) return false
    if (source.id === card?.id) {
      if (isSelfAbilityLost(ctx)) return false
      return lookup(source, rule) === true
    }
    return lookup(source, rule, seats, turnState) === true
  }
}

function canGainKeyword(ctx, keyword) {
  if (ctx.blockAllKeywordGains) return false
  const lower = String(keyword).toLocaleLowerCase('en')
  if (ctx.keywordsThatCannotBeGained?.has(lower)) return false
  return true
}

function addDerivedKeyword(ctx, keyword) {
  if (!canGainKeyword(ctx, keyword)) return false
  const lower = String(keyword).toLocaleLowerCase('en')
  if (!Array.isArray(ctx.derived.keywords)) ctx.derived.keywords = []
  if (!ctx.derived.keywords.some((k) => typeof k === 'string' && k.toLocaleLowerCase('en') === lower)) {
    ctx.derived.keywords.push(keyword)
  }
  return true
}

// CR 613.1c (Layer 3): Text-changing static effects (Swirl the Mists).
export function applyPostLayerTextStatics(ctx) {
  const { seats, turnState, derived, battlefieldController } = ctx
  const cardHasRuleFn = makeCardHasRuleFn(ctx)
  if (!battlefieldController || !Array.isArray(seats) || seats.length === 0 || !cardHasRuleFn) return
  const hasBfRule = makeHasBfRule(ctx)
  if (!hasBfRule('swirlTheMistsColorWord')) return
  const isLostFn = makeIsLostFn(ctx)
  const swirlChanges = getSwirlTheMistsColorChanges(seats, turnState, cardHasRuleFn, isLostFn)
  if (swirlChanges.length > 0) {
    if (typeof derived.oracleText === 'string' && derived.oracleText.length > 0) {
      derived.oracleText = applyTextChangesToString(derived.oracleText, swirlChanges)
    }
    if (Array.isArray(derived.keywords) && derived.keywords.length > 0) {
      derived.keywords = derived.keywords.map((k) => (typeof k === 'string' ? applyTextChangesToString(k, swirlChanges) : k))
    }
  }
}

// CR 613.1d (Layer 4): Type-, supertype-, and subtype-changing static effects.
export function applyPostLayerTypeStatics(ctx) {
  const { card, seats, turnState, options, derived, battlefieldController } = ctx
  const cardHasRuleLookup = state.cardHasRuleLookup
  const cardHasRuleFn = makeCardHasRuleFn(ctx)
  const isLostFn = makeIsLostFn(ctx)
  const bfIndex = ctx.battlefieldIndex ?? null
  const hasBfRule = makeHasBfRule(ctx)

  // A14: only a land's flood counters make it an Island (The Flood of Mars puts them on creatures too).
  if (Number.isSafeInteger(card.floodCounters) && card.floodCounters > 0 && /\bLand\b/.test(derived.typeLine.split(/\s+[—-]/, 1)[0])) {
    const [typeLine] = derived.typeLine.split(/\s+[—-]/, 1)
    const supertypes = typeLine.split(/\s+/).filter((type) =>
      ['Basic', 'Legendary', 'Snow', 'World'].includes(type))
    // A3C: a flood counter put by an "in addition to its other types" effect keeps the land's other types.
    if (card.floodAddsIsland === true) {
      const [, subtypes = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
      if (!/\bIsland\b/.test(subtypes)) derived.typeLine = `${derived.typeLine}${subtypes ? ' ' : ' — '}Island`
    } else derived.typeLine = `${[...supertypes, 'Land'].join(' ')} — Island`
  }

  // P6.2E: "Lands you control and land cards in your library are basic" (Rootpath Purifier).
  if (Array.isArray(seats) && hasBfRule('landsAndLibraryLandsAreBasic')
    && /\bLand\b/i.test(derived.typeLine.split(/\s+[—-]/, 1)[0])
    && !/\bBasic\b/i.test(derived.typeLine.split(/\s+[—-]/, 1)[0])) {
    const ownerOrController = battlefieldController ?? seats.find((seat) =>
      (seat.battlefieldCards ?? []).includes(card) || (seat.mainDeck ?? []).includes(card))
    if (ownerOrController && (ownerOrController.battlefieldCards ?? []).some((permanent) =>
      permanent.id !== card.id
      && cardHasRuleFn?.(permanent, 'landsAndLibraryLandsAreBasic') === true
      && !isLostFn(permanent))) {
      derived.typeLine = withBasicSupertype(derived.typeLine)
    }
  }

  // P6.3C: Off-battlefield creature/land subtype statics (Arcane Adaptation, Rukarumel, Dune Chanter).
  if (options.skipOffBattlefieldStatics !== true && !battlefieldController
    && Array.isArray(seats) && seats.length > 0 && cardHasRuleFn) {
    const zone = options.zone ?? 'other'
    const extraTypes = [
      ...(hasBfRule('chosenCreatureTypeOutsideBattlefield')
        ? getOffBattlefieldStaticCreatureTypes(card, zone, seats, turnState, cardHasRuleFn, isLostFn) : []),
      ...(hasBfRule('landsOutsideBattlefieldAreDeserts')
        ? getOffBattlefieldStaticLandSubtypes(card, zone, seats, turnState, cardHasRuleFn, isLostFn) : []),
    ]
    if (extraTypes.length > 0) {
      const [typesPart, subtypePart = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
      const subtypes = subtypePart.split(/\s+/).filter(Boolean)
      for (const chosen of extraTypes) {
        if (!subtypes.some((s) => s.toLocaleLowerCase('en') === chosen.toLocaleLowerCase('en'))) {
          subtypes.push(chosen)
        }
      }
      derived.typeLine = `${typesPart} — ${subtypes.join(' ')}`
    }
  }

  // Biotransference (off-battlefield creature cards are Artifacts).
  if (!battlefieldController && Array.isArray(seats) && seats.length > 0 && cardHasRuleFn
    && hasBfRule('creaturesAndCreatureCardsAreArtifacts')
    && /\bCreature\b/i.test(String(derived.typeLine ?? '')) && !/\bArtifact\b/i.test(String(derived.typeLine ?? ''))) {
    const ownerSeatId = Number.isSafeInteger(card?.ownerSeatId) ? card.ownerSeatId
      : seats.find((s) => (s.handCards ?? []).some((c) => c.id === card?.id)
        || (s.graveyardCards ?? []).some((c) => c.id === card?.id)
        || (s.exileCards ?? []).some((c) => c.id === card?.id)
        || (s.mainDeck ?? []).some((c) => c.id === card?.id))?.id
    if (Number.isSafeInteger(ownerSeatId)) {
      derived.typeLine = withBiotransferenceTypeLine(derived.typeLine, ownerSeatId, seats, turnState, cardHasRuleFn, isLostFn)
    }
  }

  if (battlefieldController && Array.isArray(seats) && seats.length > 0) {
    // Biotransference (on-battlefield creatures are Artifacts).
    if (hasBfRule('creaturesAndCreatureCardsAreArtifacts') && cardHasRuleFn) {
      derived.typeLine = withBiotransferenceTypeLine(derived.typeLine, battlefieldController.id, seats, turnState, cardHasRuleFn, isLostFn)
    }
    // Illusionary Terrain.
    if (!bfIndex || bfIndex.hasIllusionaryTerrain) {
      applyIllusionaryTerrainToLand(card, derived, seats, turnState, isLostFn)
    }
    if (cardHasRuleLookup) {
      // P6.4E: Living metal — "During your turn, this Vehicle is also a creature." (O(1) self check)
      if (cardHasRuleLookup(card, 'livingMetal') === true
        && turnState?.activeSeatId === battlefieldController.id
        && !/\bCreature\b/i.test(derived.typeLine.split(/\s+[—-]/, 1)[0])) {
        const [typesPart, subtypePart = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
        derived.typeLine = subtypePart ? `${typesPart} Creature — ${subtypePart}` : `${typesPart} Creature`
      }
      // P6.5A: Aeve, Progenitor Ooze — isn't legendary if it's a token (O(1) token + self guard).
      if (card.isToken === true && cardHasRuleLookup(card, 'notLegendaryIfToken') === true) {
        derived.typeLine = derived.typeLine.replace(/\bLegendary\s+/i, '')
      }
      // P6.4C: Bludgeon Brawl — noncreature, non-Equipment artifacts become Equipment with equip {X} (O(1) type guard).
      if (hasBfRule('bludgeonBrawlEquipment')
        && isBludgeonBrawlAffectedArtifact(card, derived)
        && hasBludgeonBrawlActive(seats, turnState, cardHasRuleFn, isLostFn)) {
        const [typesPart, subtypesPart = ''] = derived.typeLine.split(/\s+[—-]\s+/, 2)
        derived.typeLine = subtypesPart ? `${typesPart} — ${subtypesPart} Equipment` : `${typesPart} — Equipment`
        derived.bludgeonBrawlEquipCost = Number.isSafeInteger(card.cmc) ? Math.max(0, card.cmc) : 0
      }
    }
  }
}

// CR 613.1e (Layer 5): Color-changing static effects (Painter's Servant, Celestial Dawn off-battlefield).
export function applyPostLayerColorStatics(ctx) {
  const { card, seats, turnState, options, derived, battlefieldController } = ctx
  const cardHasRuleFn = makeCardHasRuleFn(ctx)
  if (options.skipOffBattlefieldStatics === true || !Array.isArray(seats) || seats.length === 0 || !cardHasRuleFn) return
  const hasBfRule = makeHasBfRule(ctx)
  const onBattlefield = Boolean(battlefieldController)
  if (!hasBfRule('paintersServantAllZonesColor') && (onBattlefield || !hasBfRule('celestialDawnOffBattlefieldWhite'))) return
  const zone = onBattlefield ? 'battlefield' : (options.zone ?? 'other')
  const isLostFn = makeIsLostFn(ctx)
  const { setColors, addColors } = getOffBattlefieldStaticColors(card, zone, seats, turnState, cardHasRuleFn, isLostFn)
  if (!onBattlefield && setColors) {
    derived.colors = [...setColors]
  }
  if (addColors.length > 0) {
    derived.colors = [...new Set([...(derived.colors ?? []), ...addColors])]
  }
}

// CR 613.1f (Layer 6): Ability-adding and ability-removing static effects.
export function applyPostLayerKeywordStatics(ctx) {
  const {
    card,
    continuousEffects,
    seats,
    turnState,
    options,
    derived,
    battlefieldController,
    deriveCardCharacteristics,
  } = ctx
  const cardHasRuleLookup = state.cardHasRuleLookup
  const cardHasRuleFn = makeCardHasRuleFn(ctx)
  const isLostFn = makeIsLostFn(ctx)
  const selfLost = isSelfAbilityLost(ctx)
  const hasBfRule = makeHasBfRule(ctx)

  if (!selfLost && cardHasRuleLookup?.(card, 'gainsFlyingWithTwelveChargeCounters') === true
    && (card.chargeCounters ?? card.counters?.charge ?? 0) >= 12) {
    addDerivedKeyword(ctx, 'Flying')
  }
  if (!selfLost && cardHasRuleLookup?.(card, 'gainsFlyingAndFirstStrikeWithNineChargeCounters') === true
    && Number.isSafeInteger(card.chargeCounters) && card.chargeCounters >= 9) {
    addDerivedKeyword(ctx, 'Flying')
    addDerivedKeyword(ctx, 'First strike')
  }

  if (battlefieldController && Array.isArray(seats) && seats.length > 0 && cardHasRuleFn) {
    // P6.3D: Blood Sun (lands lose all abilities except mana abilities).
    if (hasBfRule('landsLoseAllAbilitiesExceptMana')
      && /\bLand\b/i.test(derived.typeLine.split(/\s+[—-]/, 1)[0])
      && isBloodSunActive(seats, turnState, { cardHasRule: cardHasRuleFn, hasLostAllAbilities: isLostFn })) {
      derived.keywords = []
      derived.landsAbilitiesExceptManaRemoved = true
    }
    // P6.5D (Shimmer): each land of the chosen land type has phasing.
    if (hasBfRule('shimmerChosenLandTypePhasing')
      && /\bLand\b/i.test(derived.typeLine.split(/\s+[—-]/, 1)[0])
      && hasShimmerPhasing(card, seats, turnState, cardHasRuleFn, isLostFn, derived.typeLine)) {
      addDerivedKeyword(ctx, 'Phasing')
    }
    // P6.5D (Deification): planeswalkers you control of chosen type have hexproof.
    if (hasBfRule('deificationPlaneswalkerStatic')
      && /\bPlaneswalker\b/i.test(derived.typeLine.split(/\s+[—-]/, 1)[0])
      && hasDeificationHexproof(card, battlefieldController, seats, turnState, cardHasRuleFn, isLostFn, derived.typeLine)) {
      addDerivedKeyword(ctx, 'Hexproof')
    }
    if (/\bCreature\b/i.test(derived.typeLine)) {
      if (hasBfRule('criminalPastBackground')) {
        const cp = getCriminalPastPowerBonus(seats, turnState, card, battlefieldController.id, {
          cardHasRule: cardHasRuleFn,
          hasLostAllAbilities: isLostFn,
        })
        if (cp.menace) addDerivedKeyword(ctx, 'Menace')
      }
      // P6.4C: Rayami, First of the Fallen keyword mirror from exiled creature cards with blood counters (O(1) self guard).
      if (!selfLost && cardHasRuleLookup(card, 'rayamiBloodCounterKeywords') === true) {
        for (const kw of getRayamiMirroredKeywords(seats)) {
          addDerivedKeyword(ctx, kw)
        }
      }
      // P6.5A: Death-Mask Duplicant keyword mirror from linked exiled creature cards (O(1) self guard).
      if (!selfLost && cardHasRuleLookup(card, 'deathMaskDuplicantKeywords') === true) {
        for (const kw of getDeathMaskDuplicantKeywords(seats, card)) {
          addDerivedKeyword(ctx, kw)
        }
      }
      // P6.5A: The Tarrasque — has haste and ward {10} as long as it was cast (O(1) wasCast + self guard).
      if (!selfLost && card.wasCast === true && cardHasRuleLookup(card, 'sourceWasCastHasteWard10') === true) {
        addDerivedKeyword(ctx, 'Haste')
        if (addDerivedKeyword(ctx, 'Ward')) {
          derived.grantedWardAmounts = [...(derived.grantedWardAmounts ?? []), 10]
        }
      }
      // P6.5E: Coalition Flag flagbearer rule, Loot negative-power flag.
      applyP65eCharacteristics(card, derived, seats, turnState, {
        cardHasRule: cardHasRuleFn,
        hasLostAllAbilities: isLostFn,
      })
      // P6.4D (Earthbind): O(1) guard — if an attached Aura gained "Enchanted creature loses flying", strip Flying.
      if (Array.isArray(continuousEffects) && continuousEffects.some((e) => e?.operation?.type === 'grantEnchantedLosesFlying')) {
        const hasEarthbind = seats.some((s) => (s.battlefieldCards ?? []).some((aura) =>
          aura.attachedToCardId === card.id
          && continuousEffects.some((e) => e?.operation?.type === 'grantEnchantedLosesFlying' && e.targetCardId === aura.id)
          && !isLostFn(aura)))
        if (hasEarthbind) {
          derived.keywords = derived.keywords.filter((k) => String(k).toLowerCase() !== 'flying')
        }
      }
      // P6.4A (Kid Loki): O(1) fast-path check before scanning battlefield for kidLokiPlusOneCounterHexproof.
      if (hasBfRule('kidLokiPlusOneCounterHexproof')
        && hasPutPlusOneCounterOnCardThisTurn(turnState, card.id, battlefieldController.id)
        && (battlefieldController.battlefieldCards ?? []).some((perm) =>
          cardHasRuleFn(perm, 'kidLokiPlusOneCounterHexproof') === true && !isLostFn(perm))) {
        addDerivedKeyword(ctx, 'Hexproof')
      }
      // P6.4A (Varchild): O(1) subtype guard before checking opponents' battlefield for Survivor restrictions.
      if (hasBfRule('survivorsOpponentsControlCantBlockOrAttackYou') && /\bSurvivor\b/i.test(derived.typeLine)) {
        for (const otherSeat of seats) {
          if (otherSeat.id === battlefieldController.id) continue
          if ((otherSeat.battlefieldCards ?? []).some((perm) =>
            cardHasRuleFn(perm, 'survivorsOpponentsControlCantBlockOrAttackYou') === true && !isLostFn(perm))) {
            addDerivedKeyword(ctx, "Can't block")
            derived.cantAttackSeats = [...new Set([...(derived.cantAttackSeats ?? []), otherSeat.id])]
          }
        }
      }
    }
  }

  // Alpha Strike (CR 613.1f): compare derived Layer 1/3 names rather than raw printed names.
  if (options?.skipAlphaStrike !== true
    && Array.isArray(derived?.keywords)
    && derived.keywords.some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'alpha strike')
    && canGainKeyword(ctx, 'First Strike')
    && !derived.keywords.some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'first strike')
    && Array.isArray(turnState?.blockers) && turnState.blockers.length > 0 && card?.id) {
    const pairedIds = [
      ...turnState.blockers.filter((b) => b.cardId === card.id).map((b) => b.attackerId),
      ...turnState.blockers.filter((b) => b.attackerId === card.id).map((b) => b.cardId),
    ].filter((id) => typeof id === 'string')
    if (pairedIds.length > 0) {
      const ownName = String(derived.name ?? card.name ?? '').toLocaleLowerCase('en')
      const qualifies = Boolean(ownName) && pairedIds.some((otherId) => {
        const other = findBattlefieldCard(seats, otherId)?.card
        if (!other) return false
        if (other.isPhasedOut === true || other.isFlipped === true
          || other.isMorphedFaceDown === true || other.isDisguisedFaceDown === true
          || other.isManifestedFaceDown === true || other.isCloakedFaceDown === true
          || other.isIllusionaryMaskFaceDown === true || other.isArtifactCreature55FaceDown === true) {
          return false
        }
        const otherDerived = deriveCardCharacteristics(other, continuousEffects, seats, turnState, {
          skipDynamicPowerToughness: true,
          skipAlphaStrike: true,
        })
        const otherName = String(otherDerived?.name ?? other.name ?? '').toLocaleLowerCase('en')
        return Boolean(otherName) && otherName > ownName
      })
      if (qualifies) addDerivedKeyword(ctx, 'First Strike')
    }
  }
}

// CR 613.4c (Layer 7c): Power/toughness modifying static effects (runs BEFORE Layer 7d P/T switching).
export function applyPostLayerPowerToughnessStatics(ctx) {
  const {
    card,
    seats,
    turnState,
    options,
    derived,
    battlefieldController,
    deriveCardCharacteristics,
  } = ctx
  const cardHasRuleLookup = state.cardHasRuleLookup
  const cardHasRuleFn = makeCardHasRuleFn(ctx)
  const isLostFn = makeIsLostFn(ctx)
  const selfLost = isSelfAbilityLost(ctx)
  const hasBfRule = makeHasBfRule(ctx)

  if (options.skipOffBattlefieldStatics !== true && !battlefieldController && cardHasRuleLookup) {
    applyOffBattlefieldCreatureCda(card, derived, false, cardHasRuleLookup)
  }

  if (!battlefieldController || !Array.isArray(seats) || seats.length === 0 || !cardHasRuleFn) return
  if (!/\bCreature\b/i.test(derived.typeLine) || options.skipDynamicPowerToughness === true) return

  if (hasBfRule('chromaWhitePowerToughness') || hasBfRule('plusOnePerPlusOneCounter')
    || hasBfRule('callToArmsStatic') || hasBfRule('snowblindModifier')) {
    applyP65bCreatureModifiers(card, derived, seats, turnState, cardHasRuleFn, isLostFn)
  }
  // P6.5D (Centaur of Attention): +X/+X where X is max frequency of stored d6 results (O(1) guard).
  const centaurBonus = getCentaurStoredDiceBonus(card, seats, turnState, cardHasRuleFn, isLostFn)
  if (centaurBonus > 0 && Number.isSafeInteger(derived.power) && Number.isSafeInteger(derived.toughness)) {
    derived.power += centaurBonus
    derived.toughness += centaurBonus
  }
  // P6.5D (Common Cause): nonartifact creatures get +2/+2 as long as they all share a color.
  if (hasBfRule('commonCauseStatic') && !/\bArtifact\b/i.test(derived.typeLine.split(/\s+[—-]/, 1)[0])) {
    const ccCount = getCommonCauseBonusCount(card, seats, turnState, cardHasRuleFn, isLostFn,
      (p) => (p.id === card.id ? derived : deriveCardCharacteristics(p, turnState?.continuousEffects ?? [], seats, turnState, { skipDynamicPowerToughness: true })))
    if (ccCount > 0 && Number.isSafeInteger(derived.power) && Number.isSafeInteger(derived.toughness)) {
      derived.power += ccCount * 2
      derived.toughness += ccCount * 2
    }
  }
  if (hasBfRule('diligentZookeeperStatic') || hasBfRule('zinniaBasePowerOneBonus')) {
    applyP65fCreatureModifiers(card, derived, seats, turnState, cardHasRuleFn, isLostFn)
  }
  if (hasBfRule('criminalPastBackground')) {
    const cp = getCriminalPastPowerBonus(seats, turnState, card, battlefieldController.id, {
      cardHasRule: cardHasRuleFn,
      hasLostAllAbilities: isLostFn,
    })
    if (cp.power > 0 && Number.isSafeInteger(derived.power)) {
      derived.power += cp.power
    }
  }
  if (!selfLost && cardHasRuleLookup(card, 'idrisLinkedExileAbilities') === true) {
    const exits = card.battlefieldExits ?? 0
    for (const s of seats) {
      const ex = (s.exileCards ?? []).find((c) => c.exiledWithCardId === card.id
        && (c.exiledWithCardExits === undefined || c.exiledWithCardExits === exits))
      if (ex) {
        const mv = Number.isSafeInteger(ex.cmc) ? Math.max(0, ex.cmc) : 0
        if (mv > 0 && Number.isSafeInteger(derived.power) && Number.isSafeInteger(derived.toughness)) {
          derived.power += mv
          derived.toughness += mv
        }
        break
      }
    }
  }
  // P6.5A: Inspiring Leader Background (O(1) token guard: returns immediately for nontokens).
  if (card.isToken === true && hasBfRule('inspiringLeaderBackground') && Number.isSafeInteger(derived.power) && Number.isSafeInteger(derived.toughness)) {
    const leaderBonus = getInspiringLeaderBonus(seats, turnState, card, battlefieldController.id, {
      cardHasRule: cardHasRuleFn,
      hasLostAllAbilities: isLostFn,
    })
    if (leaderBonus > 0) {
      derived.power += leaderBonus
      derived.toughness += leaderBonus
    }
  }
  // P6.4C: Bludgeon Brawl — equipped noncreature artifacts grant +X/+0 where X is artifact's mana value.
  if (hasBfRule('bludgeonBrawlEquipment') && Number.isSafeInteger(derived.power)) {
    let bludgeonBonus = 0
    let checkedBludgeon = false
    let bludgeonActive = false
    for (const s of seats) {
      for (const perm of s.battlefieldCards ?? []) {
        if (perm.attachedToCardId === card.id
          && (perm.attachedByGrantedEquip === true || perm.bludgeonBrawlAttached === true)
          && /\bArtifact\b/i.test(perm.type_line ?? '') && !/\bEquipment\b/i.test(perm.type_line ?? '')) {
          if (!checkedBludgeon) {
            checkedBludgeon = true
            bludgeonActive = hasBludgeonBrawlActive(seats, turnState, cardHasRuleFn, isLostFn)
          }
          if (bludgeonActive) {
            bludgeonBonus += Number.isSafeInteger(perm.cmc) ? Math.max(0, perm.cmc) : 0
          }
        }
      }
    }
    if (bludgeonBonus > 0) derived.power += bludgeonBonus
  }
}

// Non-613 post-layer metadata (equip cost reduction).
export function applyPostLayerMetadata(ctx) {
  const { card, derived, battlefieldController } = ctx
  if (!battlefieldController) return
  // P6.4C: Firion token copy self equip cost reduction.
  if (Number.isSafeInteger(card.selfEquipCostReduction) && card.selfEquipCostReduction > 0) {
    derived.selfEquipCostReduction = (derived.selfEquipCostReduction ?? 0) + card.selfEquipCostReduction
  }
}

// Backwards-compatible combined entry point.
export function applyPostLayerStatics(ctx) {
  applyPostLayerTextStatics(ctx)
  applyPostLayerTypeStatics(ctx)
  applyPostLayerColorStatics(ctx)
  applyPostLayerKeywordStatics(ctx)
  applyPostLayerPowerToughnessStatics(ctx)
  applyPostLayerMetadata(ctx)
}

export { applyPostLayerStatics as applyPostLayerDerivedStatics }
