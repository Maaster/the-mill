import { getDynamicAuraEnchantFilter, isDynamicNonAura, pruneStaleTextBoxExchanges } from '../engine/domains/layers-and-text.mjs'
import { putCardIntoGraveyard } from './graveyard-moves.mjs'
import { expireCopyLayers } from '../card-rules/card-copy.mjs'
import { endLostControlGoads, expireWhileTappedCopies, linkedControlIsOver } from '../engine/duration-cleanups.mjs'
import { isContinuousEffectStillActiveP64e } from '../engine/domains/zone-and-target-rules.mjs'
import { clearStickersOnHiddenZone } from '../engine/stickers.mjs'
import { isAttractionCard, moveAttractionToJunkyard } from '../engine/attractions.mjs'
import { isContraptionCard, moveContraptionToScrapyard } from '../engine/contraptions.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  isCreature,
  isProtectedFromCard,
} from '../rules-characteristics.mjs'
import { canAuraEnchantPlayer } from '../engine/auras.mjs'
import { getCardSpell } from '../card-rules.mjs'
import { STATED_EFFECT_DURATIONS, replacementBoundToCard } from './effect-schemas.mjs'
import {
  awaitsEntryCopyChoice,
  clearCardAttachments,
  destroyUmbraArmorAura,
  countBattlefieldExit,
  recordLastKnownInformation,
  returnCardsLinkedToLeavingSource,
  lookBackEventFields,
  restoreControlLinkedPermanents,
  endLinkedControlWhere,
} from './lki-and-attachments.mjs'

export function cleanupNonBattlefieldZonesAndCopies(seats, turnState, events) {
  // A14: copies "for as long as that creature remains tapped" end once it isn't.
  expireWhileTappedCopies(seats, expireCopyLayers)
  // P6.3C: Exchange of Words ends when the enchantment leaves; Aura/Equipment copy layers end when unattached.
  pruneStaleTextBoxExchanges(seats)
  // CR 123.5: Stickers are not retained in hidden zones (hand, library).
  // CR 718.6: Attractions in graveyard/hand/library go to their owner's junkyard instead.
  // CR 704.5r / 702.128: Uncombined Augment permanents on the battlefield go to owner's graveyard,
  // and attached `augmentedCards` follow a combined Host into any non-battlefield zone.
  for (const seat of seats ?? []) {
    if (Array.isArray(seat.battlefieldCards) && seat.battlefieldCards.length > 0) {
      const keptBf = []
      let bfChanged = false
      for (const card of seat.battlefieldCards) {
        const isUncombinedAugment = /\bAugment\s+\{/i.test(String(card?.oracle_text ?? ''))
          && !/\bHost\b/i.test(String(card?.type_line ?? ''))
        if (isUncombinedAugment) {
          bfChanged = true
          const owner = seats.find((s) => s.id === (card.ownerSeatId ?? seat.id)) ?? seat
          putCardIntoGraveyard(owner, card, { from: 'battlefield', seats, turnState })
        } else {
          keptBf.push(card)
        }
      }
      if (bfChanged) {
        seat.battlefieldCards = keptBf
        seat.battlefieldCount = keptBf.length
      }
    }
    for (const [field, countField] of [['graveyardCards', 'graveyardCount'], ['exileCards', 'exileCount'], ['handCards', 'handCount'], ['mainDeck', 'deckCount']]) {
      const zoneList = seat[field]
      if (!Array.isArray(zoneList)) continue
      for (const card of [...zoneList]) {
        if (!Array.isArray(card?.augmentedCards) || card.augmentedCards.length === 0) continue
        const attached = card.augmentedCards
        delete card.augmentedCards
        for (const aug of attached) {
          const owner = seats.find((s) => s.id === (aug?.ownerSeatId ?? card.ownerSeatId ?? seat.id)) ?? seat
          owner[field] ??= []
          owner[field].push(aug)
          if (countField) owner[countField] = owner[field].length
        }
      }
    }
    for (const card of seat.handCards ?? []) clearStickersOnHiddenZone(card)
    for (const card of seat.mainDeck ?? []) clearStickersOnHiddenZone(card)
    for (const [field, countField] of [['graveyardCards', 'graveyardCount'], ['handCards', 'handCount'], ['mainDeck', 'deckCount']]) {
      if (!Array.isArray(seat[field]) || !seat[field].some((c) => isAttractionCard(c) || isContraptionCard(c))) continue
      const kept = []
      for (const card of seat[field]) {
        if (isAttractionCard(card)) moveAttractionToJunkyard(seats, card)
        else if (isContraptionCard(card)) moveContraptionToScrapyard(seats, card)
        else kept.push(card)
      }
      seat[field] = kept
      seat[countField] = kept.length
    }
  }
  for (const card of seats.flatMap((seat) => seat.battlefieldCards ?? [])) {
    expireCopyLayers(card, (until) => {
      if (typeof until?.whileAttachedByCardId !== 'string') return false
      const attachment = findBattlefieldCard(seats, until.whileAttachedByCardId)?.card
      if (!attachment) return true
      if (until.sourceExits !== undefined && (attachment.battlefieldExits ?? 0) !== until.sourceExits) return true
      return attachment.attachedToCardId !== card.id
    })
  }
  endLostControlGoads(seats)
  // RV45: only the creature whose power grew goes back; it leaves combat (506.4) and the change is reported.
  endLinkedControlWhere(seats, linkedControlIsOver(seats, turnState,
    (card) => deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)), { turnState, events })
  // P6.4E: Rootwater Matriarch — when a whileTargetEnchanted control effect ends, return control to previous controller.
  if (Array.isArray(turnState.continuousEffects)) {
    const keptEffects = []
    for (const eff of turnState.continuousEffects) {
      if (typeof eff?.whileTargetEnchantedCardId === 'string' && !isContinuousEffectStillActiveP64e(eff, seats)) {
        const live = findBattlefieldCard(seats, eff.whileTargetEnchantedCardId)
        const prevSeat = Number.isSafeInteger(eff.previousControllerSeatId)
          ? seats.find((s) => s.id === eff.previousControllerSeatId && !s.isEliminated)
          : null
        if (live && prevSeat && live.seat.id === eff.controllerSeatId && prevSeat.id !== live.seat.id) {
          const idx = live.seat.battlefieldCards.findIndex((c) => c.id === live.card.id)
          if (idx >= 0) {
            live.seat.battlefieldCards.splice(idx, 1)
            live.seat.battlefieldCount = live.seat.battlefieldCards.length
            prevSeat.battlefieldCards.push(live.card)
            prevSeat.battlefieldCount = prevSeat.battlefieldCards.length
          }
        }
        continue
      }
      keptEffects.push(eff)
    }
    turnState.continuousEffects = keptEffects
  }
}

export function checkAttachmentAndRoleStateBasedActions({
  seats,
  turnState,
  events,
  destroyedCards,
  umbraArmorAuraIds,
  deferInvalidAuraIds,
}) {
  let changed = false
    // CR 704.5d: tokens in zones other than the battlefield cease to exist.
    for (const seat of seats) {
      for (const [zoneField, countField] of [
        ['handCards', 'handCount'],
        ['graveyardCards', 'graveyardCount'],
        ['exileCards', 'exileCount'],
        ['mainDeck', 'deckCount'],
      ]) {
        if (!Array.isArray(seat[zoneField])) continue
        const before = seat[zoneField].length
        const kept = seat[zoneField].filter((card) => card?.isToken !== true)
        if (kept.length !== before) {
          seat[zoneField] = kept
          seat[countField] = kept.length
          changed = true
        }
      }
    }

    for (const auraCardId of umbraArmorAuraIds) {
      if (destroyUmbraArmorAura(seats, turnState, auraCardId, events)) changed = true
    }

    // CR 704.5m / 704.5n / 303.7c: Aura, Role, Equipment, and Fortification
    // attachment SBAs run inside the fixed-point loop so creatures losing
    // toughness from a detached Aura/Equipment are checked in the same cycle.
    const aurasToPutInGraveyard = []
    const rolesByHostAndController = new Map()
    for (const seat of seats) {
      for (const role of seat.battlefieldCards ?? []) {
        if (!/\bRole\b/.test(role.type_line ?? '') || typeof role.attachedToCardId !== 'string') continue
        const key = `${role.attachedToCardId}:${seat.id}`
        rolesByHostAndController.set(key, [...(rolesByHostAndController.get(key) ?? []), role])
      }
    }
    for (const roles of rolesByHostAndController.values()) {
      if (roles.length < 2) continue
      const newest = roles.reduce((best, role) => ((role.roleTimestamp ?? 0) > (best.roleTimestamp ?? 0) ? role : best))
      for (const role of roles) if (role !== newest) aurasToPutInGraveyard.push(role.id)
    }
    for (const seat of seats) {
      for (const equipment of seat.battlefieldCards ?? []) {
        if (equipment.invalidAuraAttachment === true) {
          if (deferInvalidAuraIds?.has(equipment.id)) {
            changed = true
            continue
          }
          aurasToPutInGraveyard.push(equipment.id)
          continue
        }
        // AP1: an Aura attached to a player who left the game, who has protection
        // from everything, or (Enchant opponent) who is now its controller (704.5m).
        // CR 614.12 / 707.9: wait until an entering clone's copy choice is made (e.g. Mirrormade returned by Lynde).
        if (Number.isSafeInteger(equipment.attachedToSeatId) && typeof equipment.attachedToCardId !== 'string') {
          if (!awaitsEntryCopyChoice(equipment)
            && !canAuraEnchantPlayer(seats, turnState, equipment, equipment.attachedToSeatId, seat.id)) {
            aurasToPutInGraveyard.push(equipment.id)
          }
          continue
        }
        // P6.3E / P6.5E: Aura enchanting a card in a graveyard (704.5m — Spellweaver Volute, Animate Dead, Dance of the Dead).
        if (typeof equipment.attachedToGraveyardCardId === 'string') {
          const gyCard = seats.flatMap((s) => s.graveyardCards ?? []).find((c) => c.id === equipment.attachedToGraveyardCardId)
          const gyFilter = getCardSpell(equipment)?.permanent?.enchantGraveyardCard
          const gyHead = (gyCard?.type_line ?? '').split('//', 1)[0]
          const gyLegal = Boolean(gyCard) && (Array.isArray(gyFilter?.types)
            ? gyFilter.types.some((t) => new RegExp(`\\b${t}\\b`, 'i').test(gyHead))
            : /\bInstant\b/i.test(gyHead))
          if (!gyLegal) {
            aurasToPutInGraveyard.push(equipment.id)
          }
          continue
        }
        if (typeof equipment.attachedToCardId !== 'string') {
          if (Boolean(getCardSpell(equipment)?.permanent?.enchantGraveyardCard)
            && !awaitsEntryCopyChoice(equipment)
            && equipment.entryProgramPending !== true
            && turnState?.pendingProcedure?.kind !== 'entryChoice') {
            aurasToPutInGraveyard.push(equipment.id)
          }
          continue
        }
        const target = findBattlefieldCard(seats, equipment.attachedToCardId)
        const targetCharacteristics = target
          ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
          : null
        const isAura = !isDynamicNonAura(equipment)
          && (/\bAura\b/i.test(equipment.type_line ?? '') || equipment.becameAura === true || Boolean(getDynamicAuraEnchantFilter(equipment)))
        const isFortification = /\bFortification\b/i.test(equipment.type_line ?? '')
        const auraMayEnchantPermanent = /\bEnchant permanent\b/i.test(equipment.oracle_text ?? '')
        const auraMayEnchantArtifact = /\bEnchant artifact\b/i.test(equipment.oracle_text ?? '')
        // SN5: an Aura with "Enchant artifact" (the whole keyword line) is legal
        // only on an artifact (303.4d).
        const auraMayEnchantOnlyArtifact = /(?:^|\n)Enchant artifact(?: \([^)\n]*\))?(?:\n|$)/.test(equipment.oracle_text ?? '')
        // TA4: an Aura with "Enchant land" (the whole keyword line) is legal
        // only on a land (303.4d).
        const auraMayEnchantLand = /(?:^|\n)Enchant land(?: \([^)\n]*\))?(?:\n|$)/.test(equipment.oracle_text ?? '')
        // TA6: "Enchant creature you control": only a creature the Aura's
        // controller controls (303.4d).
        const auraEnchantsOwnCreature = /(?:^|\n)Enchant creature you control(?: \([^)\n]*\))?(?:\n|$)/.test(equipment.oracle_text ?? '')
        // AU1 / P6.3C: what the Aura's definition (or dynamic return-as-Aura override) says it may enchant.
        const enchants = isAura ? (getDynamicAuraEnchantFilter(equipment) ?? getCardSpell(equipment)?.target?.permanentWhere) : undefined
        const animateDeadMismatch = typeof equipment.p65eAnimateDeadTargetId === 'string'
          && (!target || target.card.id !== equipment.p65eAnimateDeadTargetId
            || (equipment.p65eAnimateDeadTargetExits !== undefined
              && (target.card.battlefieldExits ?? 0) !== equipment.p65eAnimateDeadTargetExits))
        const attachmentTypeIsLegal = !animateDeadMismatch && target !== null && (enchants
          ? evaluateSourceCondition({ objects: { card: target.card.id }, match: enchants }, seats, turnState, seat.id, equipment.id)
          : isAura && auraMayEnchantLand
          ? /\bLand\b/i.test(targetCharacteristics?.typeLine ?? '')
          : isAura && auraMayEnchantOnlyArtifact
          ? /\bArtifact\b/i.test(targetCharacteristics?.typeLine ?? '')
          : isAura && auraEnchantsOwnCreature
          ? isCreature(target.card, targetCharacteristics) && target.seat.id === seat.id
          : isAura
          ? isCreature(target.card, targetCharacteristics)
            || auraMayEnchantPermanent
            || auraMayEnchantArtifact
              && /\bArtifact\b/i.test(targetCharacteristics?.typeLine ?? '')
          : equipment.attachedToLand === true
            ? isFortification && /\bLand\b/i.test(targetCharacteristics?.typeLine ?? '')
            : isCreature(target.card, targetCharacteristics))
        // RV36 (702.16d, 704.5m): an Aura on a permanent with protection from it is illegal and goes to the graveyard, unless a protection effect
        // that "doesn't remove" it made the quality (Tattoo Ward, Spectra Ward: the Aura itself, or an Aura on that permanent saying it removes no Auras).
        const equipmentCharacteristics = deriveCardCharacteristics(equipment, turnState.continuousEffects ?? [], seats, turnState)
        const auraProtectedAgainst = isAura && attachmentTypeIsLegal && target !== null
          && !/doesn't remove (?:this Aura|Auras)/i.test(equipment.oracle_text ?? '')
          && !seats.some((owner) => (owner.battlefieldCards ?? []).some((other) => other.attachedToCardId === target.card.id
            && /doesn't remove Auras/i.test(other.oracle_text ?? '')))
          && isProtectedFromCard(targetCharacteristics, equipment, equipmentCharacteristics, {
            seats, turnState, sourceSeatId: seat.id, targetSeatId: target.seat.id,
          })
        const isEquipmentCreature = !isAura && !isFortification && target !== null && isCreature(equipment, equipmentCharacteristics)
        // RV44 / CR 704.5p (301.5c): what is no Equipment any more (a Treasure granted Equip, an Equipment turned into a Forest,
        // or a DFC Equipment like Dowsing Dagger // Lost Vale that transformed into a non-Equipment back face) becomes unattached.
        const wasOrHasEquipmentFace = equipment.attachedByGrantedEquip === true
          || /\bEquipment\b/i.test(equipment.type_line ?? '')
          || (Array.isArray(equipment.card_faces) && equipment.card_faces.some((face) => /\bEquipment\b/i.test(face?.type_line ?? '')))
        const isNoAttachment = !isAura && !isFortification && target !== null
          && wasOrHasEquipmentFace
          && !/\bEquipment\b/i.test(equipmentCharacteristics?.typeLine ?? '')
        const blockedByOtherAura = isAura && attachmentTypeIsLegal && target !== null
          && targetCharacteristics?.cantBeEnchantedByOtherAuras === true
          && !(targetCharacteristics.cantBeEnchantedByOtherAurasSourceIds ?? []).includes(equipment.id)
        if (isAura && (!attachmentTypeIsLegal || auraProtectedAgainst || blockedByOtherAura)) {
          aurasToPutInGraveyard.push(equipment.id)
        } else if (!target
          // An Equipment stays attached to a creature another player controls (301.5c): only an Equip activation is limited to your creatures.
          || !attachmentTypeIsLegal
          // RV43 (301.5c, 704.5p): an Equipment that is also a creature can't equip anything (unless it says so: reconfigure ends that).
          || isEquipmentCreature || isNoAttachment) {
          delete equipment.attachedToCardId
          delete equipment.isBestowed
          delete equipment.attachedByGrantedEquip
          delete equipment.attachedToLand
          delete equipment.attachedPowerBonus
          delete equipment.attachedToughnessBonus
          delete equipment.attachedBasePower
          delete equipment.attachedBaseToughness
          delete equipment.attachedBasePowerFromControllerLifeTotal
          delete equipment.attachedBaseToughnessFromControllerLifeTotal
          delete equipment.attachedGrantedKeywordValuesFromAttachedCreaturePower
          delete equipment.attachedBecomesCreature
          delete equipment.attachedPreventsAllDamageToAttachedCreatureIfControllerHasFullParty
          delete equipment.attachedChooseNameAndCreatureTypeOnAttach
          changed = true
        }
      }
    }

    for (const auraCardId of aurasToPutInGraveyard) {
      const aura = findBattlefieldCard(seats, auraCardId)
      if (!aura) continue
      changed = true
      // The Aura as it last existed (LB2): "when enchanted creature dies" still
      // triggers though the Aura follows it to the graveyard.
      const lookBack = lookBackEventFields(aura.card)
      // LK1: its last known information too, as every other way of leaving the
      // battlefield records it ("for each age counter on it"; 608.2h).
      recordLastKnownInformation(turnState, aura.card.id, null, aura.card, aura.seat.id)
      clearCardAttachments(seats, aura.card.id)
      // O15G: control it gave "for as long as this Aura remains on the battlefield" ends as the Aura leaves.
      restoreControlLinkedPermanents(seats, aura.card.id, true, { turnState, events })
      aura.seat.battlefieldCards.splice(aura.seat.battlefieldCards.indexOf(aura.card), 1)
      if (Number.isSafeInteger(aura.seat.battlefieldCount)) aura.seat.battlefieldCount = aura.seat.battlefieldCards.length
      countBattlefieldExit(aura.card)
      // B19 (611.2a): an effect of a resolved ability of the Aura with a stated duration ("Sacrifice enchanted creature:
      // Creatures you control get +2/+0 until end of turn") lasts after the Aura leaves.
      turnState.continuousEffects = (turnState.continuousEffects ?? [])
        .filter((effect) => effect.targetCardId !== aura.card.id && (effect.sourceCardId !== aura.card.id
          || effect.isCardRuleEffect !== true && STATED_EFFECT_DURATIONS.has(effect.duration)))
      turnState.replacementEffects = (turnState.replacementEffects ?? [])
        .filter((effect) => effect.sourceCardId !== aura.card.id && !replacementBoundToCard(effect, aura.card.id))
      const auraDiesExileAndGainLife = Number.isSafeInteger(aura.card.diesExileAndGainLife) && aura.card.diesExileAndGainLife > 0
        ? aura.card.diesExileAndGainLife : undefined
      delete aura.card.diesExileAndGainLife
      if (aura.card.isToken !== true) {
        const ownerSeatId = Number.isSafeInteger(aura.card.ownerSeatId)
          ? aura.card.ownerSeatId
          : aura.seat.id
        const owner = seats.find((seat) => seat.id === ownerSeatId) ?? aura.seat
        aura.card.ownerSeatId = owner.id
        putCardIntoGraveyard(owner, aura.card, { from: 'battlefield', seats, turnState })
      }
      delete aura.card.invalidAuraAttachment
      events.push({
        type: 'aura-put-into-graveyard',
        seatId: aura.seat.id,
        cardId: aura.card.id,
        name: aura.card.name,
        typeLine: aura.card.type_line,
        ownerSeatId: aura.card.ownerSeatId ?? aura.seat.id,
        isToken: aura.card.isToken === true,
        destination: 'graveyard',
        ...(auraDiesExileAndGainLife !== undefined ? { diesExileAndGainLife: auraDiesExileAndGainLife } : {}),
        ...lookBack,
      })
      // DF2: what it exiled until it leaves returns (610.3).
      events.push(...returnCardsLinkedToLeavingSource(seats, aura.card, turnState))
    }
  return { changed }
}
