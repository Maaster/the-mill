import { unpaidSearchLockArbiters } from '../engine/domains/zone-and-target-rules.mjs'
import { hasWeftwalkingFreeFirstSpell } from '../engine/domains/combat-and-damage-shields.mjs'
import { attackedSeatOrPlaneswalkerThisTurn } from '../engine/domains/multiface-and-rooms.mjs'
import { matchesObject } from '../engine/filters.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  getActiveDerivationCache,
  hasLostAllAbilities,
} from '../rules-characteristics.mjs'
import { resolveProtectionSpec } from '../engine/protection-helpers.mjs'
import {
  applyP62aPlayerRules,
  isOwnEffectLibrarySearchProhibited,
} from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { findPlayerEffects, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import {
  collectBattlefieldContinuousEffects,
  collectBattlefieldReplacementEffects,
  doesBattlefieldProhibitLifePaymentForCosts as doesBattlefieldProhibitLifePaymentForCostsImpl,
  getMillReplacementBonus as getMillReplacementBonusImpl,
  isBattlefieldEntryProhibitedFromZone as isBattlefieldEntryProhibitedFromZoneImpl,
  refreshBattlefieldRuleEffects as refreshBattlefieldRuleEffectsImpl,
} from './card-rule-battlefield.mjs'
import { clearSectorsIfNoSpaceSculptor } from '../engine/domains/tokens-and-counters.mjs'
import { isFaceDownPermanent } from '../faces/face-down-identity.mjs'
import { cardHasRule, getCardRuleDefinition, isPermanentActiveFaceUp, storedSurfaces } from './surfaces.mjs'

// GA1: the abilities statics grant a permanent ("enchanted creature has
// '...'", "Slivers have '...'", 613.1f), each grant with its static's source
// id; "this creature" in them is the permanent. The battlefield's card-rule
// effects are applied with turnState's other continuous effects, as
// rules-characteristics orders them (a later "loses all abilities" removes
// them). `effects`: the battlefield's card-rule effects, when the caller has them.
function areCardRuleEffectsSynced(seats, continuousEffects) {
  let syncedSourceIds = null
  for (const seat of seats ?? []) {
    for (const perm of seat.battlefieldCards ?? []) {
      if (!perm || !isPermanentActiveFaceUp(perm) || perm.isPhasedOut === true) continue
      const ce = storedSurfaces(perm).rule?.continuousEffects
      if (!Array.isArray(ce) || ce.length === 0) continue
      if (!syncedSourceIds) {
        syncedSourceIds = new Set()
        for (const effect of continuousEffects) {
          if (effect?.isCardRuleEffect === true && typeof effect.sourceCardId === 'string') {
            syncedSourceIds.add(effect.sourceCardId)
          }
        }
      }
      if (!syncedSourceIds.has(perm.id)) return false
    }
  }
  return true
}

function areProvidedEffectsSynced(continuousEffects, providedEffects) {
  let cachedCount = 0
  const providedIds = new Set(providedEffects.map((e) => e?.id).filter(Boolean))
  for (const effect of continuousEffects) {
    if (effect?.isCardRuleEffect !== true) continue
    cachedCount += 1
    if (!effect.id || !providedIds.has(effect.id)) return false
  }
  return cachedCount === providedIds.size
}

export function grantedAbilitiesOf(card, seats = [], turnState = {}, effects = undefined) {
  if (typeof card?.id !== 'string' || !findBattlefieldCard(seats, card.id)) return []
  const activeCache = getActiveDerivationCache(seats, turnState)
  if (activeCache && Array.isArray(turnState?.continuousEffects)) {
    const synced = Array.isArray(effects)
      ? areProvidedEffectsSynced(activeCache.root.continuousEffects, effects)
      : (activeCache.root.cardRuleEffectsSynced ??= areCardRuleEffectsSynced(seats, activeCache.root.continuousEffects))
    if (synced) {
      if (!turnState.continuousEffects.some((effect) => effect.operation?.type === 'grantAbilities')) return []
      return deriveCardCharacteristics(card, turnState.continuousEffects, seats, turnState).grantedAbilities ?? []
    }
  }
  const cardRuleEffects = effects ?? getBattlefieldContinuousEffects(seats)
  const runtimeEffects = (turnState?.continuousEffects ?? []).filter((effect) => effect.isCardRuleEffect !== true)
  if (!cardRuleEffects.some((effect) => effect.operation?.type === 'grantAbilities')
    && !runtimeEffects.some((effect) => effect.operation?.type === 'grantAbilities')) return []
  return deriveCardCharacteristics(card, [
    ...runtimeEffects,
    ...cardRuleEffects,
  ], seats, turnState ?? {}).grantedAbilities ?? []
}

// B6: with a searching player, "<players> can't search libraries [this turn]" for that player too (getPlayerStatics).
export function isLibrarySearchProhibited(seats, turnState, searcherSeatId, sourceControllerSeatId = searcherSeatId) {
  if (!Array.isArray(seats)) return false
  if (seats.some((seat) => (seat?.battlefieldCards ?? []).some((card) => cardHasRule(card, 'prohibitsLibrarySearch', seats, turnState) === true))) return true
  if (Number.isSafeInteger(searcherSeatId) && getPlayerStatics(seats, turnState, searcherSeatId).cantSearchLibraries === true) return true
  if (Number.isSafeInteger(searcherSeatId) && unpaidSearchLockArbiters(seats, turnState, searcherSeatId, cardHasRule).length > 0) return true
  return isOwnEffectLibrarySearchProhibited(seats, turnState, searcherSeatId, sourceControllerSeatId, getCardRuleDefinition)
}

// The static abilities affecting a player right now (PS1): from the
// permanents on the battlefield with their conditions met, not face down and
// not having lost their abilities. Hand size: the latest "maximum hand size is
// N" (battlefield order), changed by the sum of raises.
export function getPlayerStatics(seats, turnState, seatId) {
  const derivationCache = getActiveDerivationCache(seats, turnState)
  if (derivationCache?.byPlayerStatics.has(seatId)) {
    return derivationCache.byPlayerStatics.get(seatId)
  }
  const result = { hexproof: false, shroud: false, cantGainLife: false, noMaximumHandSize: false, cantPlayLands: false,
    // "You may play lands from your graveyard" (SZ2).
    playLandsFromGraveyard: false,
    // The top card of a library (SZ3): looked at, revealed, and the filters of
    // the cards that may be played from there (with the static's source and controller).
    lookAtTopOfLibrary: false, revealTopOfLibrary: false, topOfLibraryPlayFilters: [],
    cantCastSharedTypeWithTopOfLibrary: false,
    stickerKickerCreatures: false,
    maximumHandSize: null, maximumHandSizeChange: 0, additionalLandPlays: 0, unlimitedLandPlays: false,
    // O23F: dice rolled in addition, the lowest ignored (Wyll, Blade of Frontiers).
    rollsExtraDice: 0,
    // #408: Un-set dice statics (Squirrel-Powered Scheme, Krark's Other Thumb, Clam-I-Am).
    dieRollBonus: 0,
    krarksOtherThumb: false,
    clamRerollThree: false,
    // #401: Planechase statics (Ichor Elixir, Susan Foreman).
    rollsExtraPlanarDice: 0,
    planeswalkLookTopTwo: false,
    // O23G / A6H / A6I: damage can't reduce this player's life total below 1 (or damageLifeFloor).
    damageCantReduceLifeBelowOne: false,
    damageLifeFloor: null,
    // "You may cast <spells> as though they had flash" (FL3): filters on the spell's card.
    flashSpellFilters: [],
    // "<Players> can't cast <spells>" (CC1): filters on the spell's card, with
    // the static's source and controller; "can't cast more than N spells each
    // turn": the lowest limit.
    cantCastFilters: [], cantActivateFilters: [], cantSacrificeFilters: [], spendAnyColorSpellFilters: [], spellsEachTurnLimit: null, noncreatureSpellsEachTurnLimit: null,
    // "<Spells> you cast [from your hand] have cascade" (SZ1): a filter on the
    // spell's card, whether it must be cast from the hand, and the keywords.
    grantedSpellKeywords: [],
    // "Creatures can't attack you [or planeswalkers you control] unless their
    // controller pays {N} for each" (AT1): each tax, with what it protects.
    attackTaxes: [],
    // "You can't lose the game", "your opponents can't win the game" (RL2), "players can't lose life" (A5B), "life total can't change" (B15).
    cantLoseGame: false, cantWinGame: false, cantLoseLife: false, lifeTotalCantChange: false,
    playWithHandRevealed: false, drawFromBottom: false,
    // "You don't lose the game for having 0 or less life" (704.5a).
    noLossForZeroLife: false,
    // "Skip your draw step", "players skip their untap steps" (RL3), "skip extra turns" (A5C).
    skipDrawStep: false, skipUntapStep: false, skipUpkeepStep: false, skipExtraTurns: false, radiationGainsLife: false,
    // B6: "<players> can't search libraries [this turn]".
    cantSearchLibraries: false,
    castOnlyAsSorcery: false,
    // "<Spells> [you control] can't be countered" (RL4): filters on the
    // spell's card, with the static's source and controller.
    uncounterableSpellFilters: [],
    // "Cards in graveyards can't be the targets of spells or abilities" (ST4):
    // the cards in this player's graveyard.
    graveyardCardsCantBeTargeted: false,
    // PZ2: keywords granted to cards in this player's graveyard (zone-keyword-grants.mjs).
    zoneKeywordGrants: [],
    // PZ3 / B1: "during each of your turns, you may cast <cards> from your [or any] graveyard" (graveyard-cast-statics.mjs).
    graveyardCastPermissions: [],
    // B1: separate graveyard land-play permissions (Coram) and free-cast statics (Omniscience, Dracogenesis, Omnipresence, Aluren, Zaffai).
    graveyardLandPlayPermissions: [],
    freeCastStatics: [],
    // B14: static play/cast permissions from exile (exile-play-statics.mjs).
    exilePlayPermissions: [],
    // PZ4: "can't cast more than N <kind> spells each turn": each filter and limit.
    kindSpellLimits: [],
    // B12: player hexproof-from and protection-from entries.
    hexproofFrom: [],
    protections: [],
    // P6.2D: boast twice (Birgi) and added permanent-spell types (Secret Arcade).
    canBoastTwice: false,
    permanentSpellsAddTypes: [] }
  // DP1: "players can't gain life this turn".
  if (turnState && hasPlayerEffect(turnState, 'cantGainLife', seatId)) result.cantGainLife = true
  // A2A: "you gain hexproof until end of turn" (a player effect).
  if (turnState && hasPlayerEffect(turnState, 'hexproof', seatId)) result.hexproof = true
  if (turnState && hasPlayerEffect(turnState, 'shroud', seatId)) result.shroud = true
  if (turnState) {
    for (const effect of findPlayerEffects(turnState, 'hexproofFrom', seatId)) {
      if (Array.isArray(effect.qualities)) result.hexproofFrom.push(...effect.qualities)
    }
    for (const effect of findPlayerEffects(turnState, 'protectionFrom', seatId)) {
      if (effect.protection) result.protections.push(effect.protection)
    }
  }
  // A5B / A6H: turn/game player effects read into getPlayerStatics (supports optional `condition` for emblems).
  const activeEffectHolds = (key) => Boolean(turnState && findPlayerEffects(turnState, key, seatId).some((effect) =>
    effect.condition === undefined || evaluateSourceCondition(effect.condition, seats, turnState, effect.controllerSeatId ?? seatId, effect.sourceCardId ?? null)))
  for (const key of ['damageCantReduceLifeBelowOne', 'noMaximumHandSize', 'cantLoseLife', 'lifeTotalCantChange', 'cantLoseGame', 'cantWinGame', 'cantSearchLibraries']) {
    if (activeEffectHolds(key)) result[key] = true
  }
  if (turnState) {
    for (const effect of findPlayerEffects(turnState, 'maximumHandSizeReducedBy', seatId)) {
      if (Number.isSafeInteger(effect.amount) && effect.amount > 0) result.maximumHandSizeChange -= effect.amount
    }
    // P6.3E: Stromgald Spy — defending player plays with hand revealed while source remains on battlefield.
    for (const effect of findPlayerEffects(turnState, 'playWithHandRevealedWhileSourceOnBattlefield', seatId)) {
      const source = typeof effect.sourceCardId === 'string' ? findBattlefieldCard(seats, effect.sourceCardId)?.card : null
      if (source && (effect.sourceBattlefieldExits === undefined || (source.battlefieldExits ?? 0) === effect.sourceBattlefieldExits)) {
        result.playWithHandRevealed = true
      }
    }
  }
  if (result.damageCantReduceLifeBelowOne) result.damageLifeFloor = Math.max(result.damageLifeFloor ?? 0, 1)
  // B14A: "until end of turn, you may play lands and cast spells from your graveyard" (a player effect).
  if (turnState) {
    for (const effect of findPlayerEffects(turnState, 'playFromGraveyard', seatId)) {
      result.playLandsFromGraveyard = true
      result.graveyardCastPermissions.push({ cards: { not: { types: ['Land'] } }, unlimited: true, controllerSeatId: seatId,
        sourceCardId: effect.sourceCardId ?? '' })
    }
    // P6.2D: "you may cast spells from your graveyard this turn" (Forgotten Cellar; spells only, not lands).
    for (const effect of findPlayerEffects(turnState, 'castSpellsFromGraveyard', seatId)) {
      result.graveyardCastPermissions.push({ cards: { not: { types: ['Land'] } }, unlimited: true, controllerSeatId: seatId,
        sourceCardId: effect.sourceCardId ?? '' })
    }
    // P6.2C: "Until end of turn, you may cast instant and sorcery spells from any graveyard. If a spell cast this way would be put into a graveyard, exile it instead."
    for (const effect of findPlayerEffects(turnState, 'castInstantSorceryFromAnyGraveyardExile', seatId)) {
      result.graveyardCastPermissions.push({ cards: { anyTypes: ['Instant', 'Sorcery'] }, unlimited: true, anyGraveyard: true,
        exileInstead: true, controllerSeatId: seatId, sourceCardId: effect.sourceCardId ?? '' })
    }
    // P6.2C: "You may cast a creature spell from your graveyard this turn. If you do, it enters with a finality counter on it and is a Vampire in addition to its other types."
    for (const effect of findPlayerEffects(turnState, 'castCreatureFromGraveyardFinalityVampire', seatId)) {
      result.graveyardCastPermissions.push({ cards: { types: ['Creature'] }, oneShotEffectKind: 'castCreatureFromGraveyardFinalityVampire',
        entryCounters: [{ counterType: 'finality', amount: 1 }], addSubtypes: ['Vampire'],
        controllerSeatId: seatId, sourceCardId: effect.sourceCardId ?? '' })
    }
  }
  const staticCardSources = []
  for (const controller of seats) {
    for (const card of controller.battlefieldCards ?? []) {
      staticCardSources.push({ controllerId: controller.id, card, isPlane: false })
    }
  }
  if (turnState?.planechaseEnabled === true && Array.isArray(turnState.activePlanes) && turnState.activePlanes.length > 0) {
    const planarControllerSeatId = Number.isSafeInteger(turnState.planarControllerSeatId)
      ? turnState.planarControllerSeatId
      : (turnState.activeSeatId ?? seats[0]?.id ?? null)
    if (planarControllerSeatId !== null) {
      for (const plane of turnState.activePlanes) {
        if (plane && typeof plane.id === 'string') {
          staticCardSources.push({ controllerId: planarControllerSeatId, card: plane, isPlane: true })
        }
      }
    }
  }
  for (const { controllerId, card, isPlane } of staticCardSources) {
    const controller = { id: controllerId }
    const entries = storedSurfaces(card).rule?.playerStatics
    // P6.4D (Runed Halo): "You have protection from the chosen card name."
    if (!isPlane && controller.id === seatId && typeof card.chosenCardName === 'string' && card.chosenCardName.length > 0
      && cardHasRule(card, 'playerProtectionFromChosenName', seats, turnState ?? {}) === true
      && !hasLostAllAbilities(card, seats, turnState ?? {})) {
      result.protections.push({ kind: 'cardName', name: card.chosenCardName })
    }
    if (!Array.isArray(entries) || entries.length === 0) continue
    if (!isPlane && (!isPermanentActiveFaceUp(card) || hasLostAllAbilities(card, seats, turnState ?? {}))) continue
    for (const entry of entries) {
        if (entry.players === 'you' && controller.id !== seatId) continue
        if (entry.players === 'opponents' && controller.id === seatId) continue
        // SC3: the players other than the active player; the enchanted creature's controller.
        if (entry.players === 'active' && seatId !== turnState?.activeSeatId) continue
        if (entry.players === 'nonActive' && seatId === turnState?.activeSeatId) continue
        if (entry.players === 'enchantedController' && !seats.some((owner) => owner.id === seatId
          && (owner.battlefieldCards ?? []).some((permanent) => permanent.id === card.attachedToCardId))) continue
        // P6.4D (Cloudsteel Kirin): opponents of the attached creature's controller.
        if (entry.players === 'enchantedControllerOpponents') {
          const hostOwner = seats.find((owner) => (owner.battlefieldCards ?? []).some((permanent) => permanent.id === card.attachedToCardId))
          if (!hostOwner || hostOwner.id === seatId) continue
        }
        // AP1: the player the Aura enchants.
        if (entry.players === 'enchantedPlayer' && card.attachedToSeatId !== seatId) continue
        // A12: the defending player of this creature while it is attacking (506.2; a planeswalker's or battle's controller too).
        if (entry.players === 'defendingOfSource' && !(turnState?.attackers ?? []).some((attack) => attack.cardId === card.id
          && attack.defenderSeatId === seatId)) continue
        // P6.2C: "Each opponent who attacked you or a planeswalker you control this turn" (Sandswirl Wanderglyph).
        if (entry.players === 'opponentsWhoAttackedYouOrPlaneswalkerThisTurn'
          && (controller.id === seatId || !attackedSeatOrPlaneswalkerThisTurn(turnState, seatId, controller.id))) continue
        if (entry.when && !evaluateSourceCondition(entry.when, seats, turnState ?? {}, controller.id, card.id)) continue
        for (const key of ['hexproof', 'shroud', 'cantGainLife', 'noMaximumHandSize', 'playLandsFromGraveyard',
          'lookAtTopOfLibrary', 'revealTopOfLibrary', 'cantCastSharedTypeWithTopOfLibrary', 'stickerKickerCreatures', 'krarksOtherThumb', 'clamRerollThree', 'cantLoseGame', 'cantWinGame', 'noLossForZeroLife',
          'skipDrawStep', 'skipUntapStep', 'skipUpkeepStep', 'skipExtraTurns', 'radiationGainsLife', 'graveyardCardsCantBeTargeted',
          'cantPlayLands', 'unlimitedLandPlays', 'damageCantReduceLifeBelowOne', 'cantSearchLibraries', 'castOnlyAsSorcery',
          'playWithHandRevealed', 'lifeTotalCantChange', 'drawFromBottom', 'planeswalkLookTopTwo']) {
          if (entry[key] === true) result[key] = true
        }
        if (typeof entry.maximumHandSizeCounter === 'string' && entry.maximumHandSizeCounter.length > 0) {
          result.maximumHandSize = getCounterAmount(card, entry.maximumHandSizeCounter)
        }
        if (entry.damageCantReduceLifeBelowOne === true) result.damageLifeFloor = Math.max(result.damageLifeFloor ?? 0, 1)
        if (Number.isSafeInteger(entry.damageCantReduceLifeBelow) && entry.damageCantReduceLifeBelow >= 1) {
          result.damageLifeFloor = Math.max(result.damageLifeFloor ?? 0, entry.damageCantReduceLifeBelow)
        }
        if (Number.isSafeInteger(entry.maximumHandSize)) result.maximumHandSize = entry.maximumHandSize
        if (Number.isSafeInteger(entry.maximumHandSizeChange)) result.maximumHandSizeChange += entry.maximumHandSizeChange
        if (Number.isSafeInteger(entry.additionalLandPlays)) result.additionalLandPlays += entry.additionalLandPlays
        if (Number.isSafeInteger(entry.rollsExtraDice)) result.rollsExtraDice += entry.rollsExtraDice
        if (Number.isSafeInteger(entry.dieRollBonus)) result.dieRollBonus += entry.dieRollBonus
        if (Number.isSafeInteger(entry.rollsExtraPlanarDice)) result.rollsExtraPlanarDice += entry.rollsExtraPlanarDice
        if (entry.castWithFlash && typeof entry.castWithFlash === 'object') {
          result.flashSpellFilters.push({ filter: entry.castWithFlash, controllerSeatId: controller.id, sourceCardId: card.id })
        }
        if (entry.playFromTopOfLibrary && typeof entry.playFromTopOfLibrary === 'object') {
          const isExtended = entry.playFromTopOfLibrary.cards !== undefined
          result.topOfLibraryPlayFilters.push({
            filter: isExtended ? entry.playFromTopOfLibrary.cards : entry.playFromTopOfLibrary,
            ...(isExtended && entry.playFromTopOfLibrary.oncePerTurn === true ? { oncePerTurn: true } : {}),
            ...(isExtended && entry.playFromTopOfLibrary.asThoughFlash === true ? { asThoughFlash: true } : {}),
            ...(isExtended && entry.playFromTopOfLibrary.grantHasteUntilEndOfTurn === true ? { grantHasteUntilEndOfTurn: true } : {}),
            ...(isExtended && Array.isArray(entry.playFromTopOfLibrary.entryCounters) ? { entryCounters: structuredClone(entry.playFromTopOfLibrary.entryCounters) } : {}),
            ...(isExtended && entry.playFromTopOfLibrary.sharesTypeWithExiledWithSource === true ? { sharesTypeWithExiledWithSource: true } : {}),
            ...(isExtended && Array.isArray(entry.playFromTopOfLibrary.additionalCostParts) ? { additionalCostParts: structuredClone(entry.playFromTopOfLibrary.additionalCostParts) } : {}),
            controllerSeatId: controller.id,
            sourceCardId: card.id,
            sourceExits: card.battlefieldExits ?? 0,
          })
        }
        if (entry.uncounterableSpells && typeof entry.uncounterableSpells === 'object') {
          result.uncounterableSpellFilters.push({ filter: entry.uncounterableSpells, controllerSeatId: controller.id,
            sourceCardId: card.id })
        }
        if (entry.cantCast && typeof entry.cantCast === 'object') {
          result.cantCastFilters.push({ filter: entry.cantCast, controllerSeatId: controller.id, sourceCardId: card.id, name: card.name })
        }
        // S3F: "activated abilities of sources with <a quality> can't be activated" (mana abilities included).
        if (entry.cantActivate && typeof entry.cantActivate === 'object') {
          result.cantActivateFilters.push({ filter: entry.cantActivate, controllerSeatId: controller.id, sourceCardId: card.id, name: card.name })
        }
        if (entry.cantSacrifice && typeof entry.cantSacrifice === 'object') {
          result.cantSacrificeFilters.push({ filter: entry.cantSacrifice, controllerSeatId: controller.id, sourceCardId: card.id, name: card.name })
        }
        if (Array.isArray(entry.protections)) {
          for (const spec of entry.protections) {
            const resolved = resolveProtectionSpec(spec, {
              seats, turnState: turnState ?? {}, controllerSeatId: controller.id, sourceCardId: card.id, targetSeatId: seatId,
              deriveCharacteristics: deriveCardCharacteristics,
            })
            if (resolved) result.protections.push(resolved)
          }
        }
        if (Array.isArray(entry.hexproofFrom)) {
          result.hexproofFrom.push(...entry.hexproofFrom)
        }
        // B4: "... can't activate abilities that aren't mana abilities" (`cantActivateNonMana`).
        if (entry.cantActivateNonMana && typeof entry.cantActivateNonMana === 'object') {
          result.cantActivateFilters.push({ filter: entry.cantActivateNonMana, controllerSeatId: controller.id, sourceCardId: card.id, name: card.name,
            exceptMana: true })
        }
        // P6.2B: "... can't activate abilities that aren't mana abilities or loyalty abilities" (Overwhelming Splendor).
        if (entry.cantActivateNonManaNonLoyalty && typeof entry.cantActivateNonManaNonLoyalty === 'object') {
          result.cantActivateFilters.push({ filter: entry.cantActivateNonManaNonLoyalty, controllerSeatId: controller.id, sourceCardId: card.id, name: card.name,
            exceptMana: true, exceptLoyalty: true })
        }
        // P6.2B: "You may spend mana as though it were mana of any color to cast <spells>" (Oath of Nissa).
        if (entry.spendAnyColorForSpells && typeof entry.spendAnyColorForSpells === 'object') {
          result.spendAnyColorSpellFilters.push({ filter: entry.spendAnyColorForSpells, controllerSeatId: controller.id, sourceCardId: card.id })
        }
        if (entry.grantSpellKeywords && typeof entry.grantSpellKeywords === 'object') {
          result.grantedSpellKeywords.push({ spells: entry.grantSpellKeywords.spells, fromHand: entry.grantSpellKeywords.fromHand === true,
            fromExile: entry.grantSpellKeywords.fromExile === true,
            ...(entry.grantSpellKeywords.notFromHand === true ? { notFromHand: true } : {}),
            ...(entry.grantSpellKeywords.firstThisTurn === true ? { firstThisTurn: true } : {}),
            ...(entry.grantSpellKeywords.firstMatchingCategory ? { firstMatchingCategory: entry.grantSpellKeywords.firstMatchingCategory } : {}),
            ...(entry.grantSpellKeywords.maxManaValue !== undefined ? { maxManaValue: structuredClone(entry.grantSpellKeywords.maxManaValue) } : {}),
            keywords: [...entry.grantSpellKeywords.keywords], controllerSeatId: controller.id, sourceCardId: card.id })
        }
        if (entry.kindSpellsEachTurnLimit && typeof entry.kindSpellsEachTurnLimit === 'object') {
          result.kindSpellLimits.push({ ...structuredClone(entry.kindSpellsEachTurnLimit), controllerSeatId: controller.id,
            sourceCardId: card.id, name: card.name })
        }
        if (entry.castFromGraveyard && typeof entry.castFromGraveyard === 'object') {
          result.graveyardCastPermissions.push({ ...structuredClone(entry.castFromGraveyard), controllerSeatId: controller.id,
            sourceCardId: card.id })
        }
        if (entry.playLandFromGraveyard && typeof entry.playLandFromGraveyard === 'object') {
          result.graveyardLandPlayPermissions.push({ ...structuredClone(entry.playLandFromGraveyard), controllerSeatId: controller.id,
            sourceCardId: card.id })
        }
        if (entry.castWithoutPayingManaCost && typeof entry.castWithoutPayingManaCost === 'object') {
          result.freeCastStatics.push({ ...structuredClone(entry.castWithoutPayingManaCost), controllerSeatId: controller.id,
            sourceCardId: card.id, sourceExits: card.battlefieldExits ?? 0 })
        }
        // B24: special action costs (plot, foretell) and foretell on any player's turn (engine/b24-exile-keywords.mjs).
        if (entry.plotFromLibraryTop === true) result.plotFromLibraryTop = true
        if (entry.grantHandForetell && typeof entry.grantHandForetell === 'object') {
          (result.handForetellGrants ??= []).push({ ...structuredClone(entry.grantHandForetell), controllerSeatId: controller.id, sourceCardId: card.id })
        }
        if (entry.specialActionCost && typeof entry.specialActionCost === 'object') {
          (result.specialActionCosts ??= []).push({ ...structuredClone(entry.specialActionCost), controllerSeatId: controller.id, sourceCardId: card.id })
        }
        if (entry.playFromExile && typeof entry.playFromExile === 'object') {
          result.exilePlayPermissions.push({ ...structuredClone(entry.playFromExile), controllerSeatId: controller.id,
            sourceCardId: card.id, sourceExits: card.battlefieldExits ?? 0 })
        }
        if (entry.canBoastTwice === true) result.canBoastTwice = true
        if (Array.isArray(entry.permanentSpellsAddTypes)) {
          for (const addedType of entry.permanentSpellsAddTypes) {
            if (!result.permanentSpellsAddTypes.includes(addedType)) result.permanentSpellsAddTypes.push(addedType)
          }
        }
        if (entry.grantZoneKeyword && typeof entry.grantZoneKeyword === 'object') {
          result.zoneKeywordGrants.push({ ...structuredClone(entry.grantZoneKeyword), controllerSeatId: controller.id, sourceCardId: card.id })
        }
        if (entry.attackTax && typeof entry.attackTax === 'object'
          && (Number.isSafeInteger(entry.attackTax.generic) || entry.attackTax.genericCount)) {
          // MY4: a counted tax (genericCount) and the attackers it applies to.
          result.attackTaxes.push({ ...(Number.isSafeInteger(entry.attackTax.generic) ? { generic: entry.attackTax.generic } : {}),
            ...(entry.attackTax.genericCount ? { genericCount: structuredClone(entry.attackTax.genericCount) } : {}),
            ...(entry.attackTax.attackers ? { attackers: structuredClone(entry.attackTax.attackers) } : {}),
            attacking: entry.attackTax.attacking, controllerSeatId: controller.id, sourceCardId: card.id, name: card.name })
        }
        if (Number.isSafeInteger(entry.noncreatureSpellsEachTurnLimit)) {
          result.noncreatureSpellsEachTurnLimit = Math.min(result.noncreatureSpellsEachTurnLimit
            ?? entry.noncreatureSpellsEachTurnLimit, entry.noncreatureSpellsEachTurnLimit)
        }
        if (Number.isSafeInteger(entry.spellsEachTurnLimit)) {
          result.spellsEachTurnLimit = Math.min(result.spellsEachTurnLimit ?? entry.spellsEachTurnLimit, entry.spellsEachTurnLimit)
        }
    }
  }
  applyP62aPlayerRules(turnState, seatId, result)
  // P6.4A: player rules from permanent statics & turn-scoped playerEffects.
  for (const eff of findPlayerEffects(turnState, 'nextSpellFreeCast', seatId)) {
    if ((eff.remaining ?? 0) <= 0) continue
    result.freeCastStatics.push({
      cards: {
        ...(Array.isArray(eff.colors) ? { anyColor: eff.colors } : {}),
        ...(Array.isArray(eff.types) ? { types: eff.types } : {}),
      },
      controllerSeatId: seatId,
      sourceCardId: eff.sourceCardId ?? `next-spell-free-${eff.createdTurnNumber}`,
      sourceExits: 0,
      p64aNextSpellFreeEffect: eff,
    })
  }
  const actorSeatForP64a = seats.find((s) => s.id === seatId)
  for (const perm of actorSeatForP64a?.battlefieldCards ?? []) {
    if (cardHasRule(perm, 'demonOfFatesDesignAltCost', seats, turnState) === true) {
      result.freeCastStatics.push({
        cards: { types: ['Enchantment'] },
        oncePerTurn: true,
        yourTurnOnly: true,
        payLifeEqualToManaValue: true,
        controllerSeatId: seatId,
        sourceCardId: perm.id,
        sourceExits: perm.battlefieldExits ?? 0,
      })
    }
  }
  // P6.5F (Weftwalking): "The first spell each player casts during each of their turns may be cast without paying its mana cost."
  if (hasWeftwalkingFreeFirstSpell(seats, turnState, seatId, cardHasRule, hasLostAllAbilities)) {
    result.freeCastStatics.push({
      cards: {},
      yourTurnOnly: true,
      controllerSeatId: seatId,
      sourceCardId: 'weftwalking-free-first',
      sourceExits: 0,
      p65fWeftwalking: true,
    })
  }
  // #406: Two Streams Facility ("Each player who last chose green anchor may play an additional land during each of their turns.")
  if (turnState?.planechaseEnabled === true && turnState?.planarPlayerChoices?.[seatId] === 'greenAnchor') {
    result.additionalLandPlays += 1
  }
  // B15: "Your life total can't change" (CR 119.8) implies you can't gain or lose life.
  if (result.lifeTotalCantChange) {
    result.cantGainLife = true
    result.cantLoseLife = true
  }
  if (derivationCache) {
    derivationCache.byPlayerStatics.set(seatId, result)
  }
  return result
}

export function hasNoMaximumHandSize(seats, seatId, turnState = {}) {
  if (getPlayerStatics(seats, turnState, seatId).noMaximumHandSize) return true
  // EM1: "you have no maximum hand size for the rest of the game".
  if (hasPlayerEffect(turnState, 'noMaximumHandSize', seatId)) return true
  const seat = seats.find((item) => item.id === seatId)
  if (seat?.battlefieldCards?.some((card) =>
    cardHasRule(card, 'noMaximumHandSize') === true)) return true
  return seats.some((controller) => controller.battlefieldCards?.some((card) =>
    cardHasRule(card, 'noMaximumHandSizeForAllPlayers') === true))
}

export function getMaximumHandSize(seats, seatId, turnState = {}) {
  if (hasNoMaximumHandSize(seats, seatId, turnState)) return Infinity
  const playerStatics = getPlayerStatics(seats, turnState, seatId)
  const seat = seats.find((item) => item.id === seatId)
  const overrides = [
    ...(seat?.battlefieldCards ?? []).map((card) =>
      storedSurfaces(card).rule?.maximumHandSize),
    ...seats.flatMap((controller) => (controller.battlefieldCards ?? [])
      .filter((card) => card.chosenOpponentSeatId === seatId)
      .map((card) => storedSurfaces(card).rule?.maximumHandSizeForChosenPlayer)),
  ].filter(Number.isSafeInteger)
  const base = playerStatics.maximumHandSize ?? (overrides.length > 0 ? Math.max(...overrides) : 7)
  return Math.max(0, base + playerStatics.maximumHandSizeChange)
}

export function isSacrificeProhibitedByPlayerStatics(seats, turnState, controllerSeatId, card) {
  const controller = seats.find((seat) => seat.id === controllerSeatId)
  if (!controller || !card) return false
  return getPlayerStatics(seats, turnState ?? {}, controllerSeatId).cantSacrificeFilters.some(({ filter, controllerSeatId: srcCtrl, sourceCardId }) =>
    matchesObject({ seats, turnState: turnState ?? {}, bindings: {}, subject: null, stackObject: { controllerSeatId: srcCtrl, sourceCardId } }, card, controller, filter))
}

const readRule = (card) => storedSurfaces(card).rule

export function getBattlefieldContinuousEffects(seats, turnState = null) {
  return collectBattlefieldContinuousEffects(seats, readRule, undefined, turnState)
}

export function doesOrbOfDreamsApply(seats, enteringCardId) {
  return seats.some((seat) => (seat.battlefieldCards ?? []).some((card) =>
    card.id !== enteringCardId
    && !isFaceDownPermanent(card)
    && cardHasRule(card, 'permanentsEnterTapped') === true))
}

import { buildEnteringBattlefieldContext } from '../engine/entering-characteristics.mjs'
// "<Permanents> enter tapped" statics (ET1): whether one applies to `card`, a
// permanent just put onto the battlefield. They apply when they already exist
// as it enters: not from a permanent entering at the same time, and taking the
// entering permanent's own static continuous effects into account (CR 614.12).
export function entersTappedByStatic(seats, turnState, card, enteringIds = new Set([card.id])) {
  const controllerSeatId = seats.find((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === card.id))?.id
  const enteringCtx = buildEnteringBattlefieldContext(seats, turnState, card, controllerSeatId, {
    enteringIds,
    includeOwnStatics: true,
  })
  const effects = enteringCtx.effects.filter((effect) =>
    effect.operation?.type !== 'entersTapped'
    || !enteringIds.has(effect.sourceCardId)
    // A5D: a permanent's own conditional "enters tapped if ..." applies to itself as it enters.
    || effect.targetSelector === 'sourcePermanent' && effect.sourceCardId === card.id)
  const ownEntersTapped = (storedSurfaces(card).rule?.continuousEffects ?? [])
    .filter((effect) => effect.operation?.type === 'entersTapped' && effect.targetSelector === 'sourcePermanent')
    .map((effect, index) => ({ ...effect, id: `own-enters-tapped:${card.id}:${index}`, sourceCardId: card.id, controllerSeatId, duration: 'whileSourceOnBattlefield' }))
  const combined = ownEntersTapped.length ? [...effects, ...ownEntersTapped] : effects
  return combined.some((effect) => effect.operation?.type === 'entersTapped')
    && deriveCardCharacteristics(card, combined, enteringCtx.seats, enteringCtx.turnState).entersTapped === true
}

export function getBattlefieldReplacementEffects(seats, turnState = null) {
  return collectBattlefieldReplacementEffects(seats, readRule, undefined, turnState)
}

export function isBattlefieldEntryProhibitedFromZone(seats, card, zone, turnState) {
  return isBattlefieldEntryProhibitedFromZoneImpl(
    seats, card, zone, readRule, turnState,
  )
}

export function getMillReplacementBonus(seats, millingSeatId) {
  return getMillReplacementBonusImpl(
    seats, millingSeatId, getBattlefieldReplacementEffects,
  )
}

export function doesBattlefieldProhibitLifePaymentForCosts(seats) {
  return doesBattlefieldProhibitLifePaymentForCostsImpl(
    seats, readRule,
  )
}

export function refreshBattlefieldRuleEffects(seats, turnState) {
  refreshBattlefieldRuleEffectsImpl(
    seats,
    turnState,
    getBattlefieldContinuousEffects,
    getBattlefieldReplacementEffects,
  )
  // A permanent that lost all its abilities has no replacement abilities.
  // (Its static abilities are left out while characteristics are derived.)
  turnState.replacementEffects = turnState.replacementEffects.filter((effect) => effect.isCardRuleEffect !== true
    || effect.isPlaneEffect === true
    || !hasLostAllAbilities(findBattlefieldCard(seats, effect.sourceCardId)?.card ?? {}, seats, turnState))
  if (seats.some((seat) => (seat.battlefieldCards ?? []).some((perm) => perm.spaceSector !== undefined))) {
    clearSectorsIfNoSpaceSculptor(seats, turnState, cardHasRule, hasLostAllAbilities)
  }
}
