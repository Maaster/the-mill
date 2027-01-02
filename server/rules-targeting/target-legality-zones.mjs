import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities, isCreature } from '../rules-characteristics.mjs'
import { hasTomikLandProtection } from '../engine/domains/combat-statics.mjs'
import { isSpellNotCast, isSpellNotCastFromOwnersHand } from '../engine/domains/mana-rules.mjs'
import { cardHasRule, getPlayerStatics, isPermanentActiveFaceUp } from '../card-rules.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { bestowedStackObject } from '../engine/spell-cast-helpers.mjs'
import { isFaceDownInExile } from '../engine/exile-and-escape-helpers.mjs'
import { wasCardPutIntoGraveyardThisTurn } from '../engine/domains/layers-and-text.mjs'
import { inferTargetsFromInstructions } from './target-inference.mjs'

function spellCardOnStack(stackObject) {
  const card = stackObject.cardSnapshot ?? {}
  const xSymbols = String(card.mana_cost ?? '').match(/\{X\}/g)?.length ?? 0
  // CT2: the announced X is kept on the spell's card (spellXValue).
  const announced = stackObject.xValue ?? card.spellXValue
  const x = Number.isSafeInteger(announced) ? announced : 0
  return { ...card, cmc: (Number.isFinite(card.cmc) ? card.cmc : 0) + x * xSymbols }
}

// XR1: the source with the announced X, for a target limited by X ("mana value X
// or less"); X is announced before targets are chosen (601.2b-c).

export function relatedController(seats, turnState, cardId, target) {
  return findBattlefieldCard(seats, cardId)?.seat.id
    ?? (turnState?.lastKnownInformation ?? []).findLast((entry) => entry.cardId === cardId)?.controllerSeatId ?? target.relatedControllerSeatId
}

export function matchesTargetWhere(seats, turnState, target, controllerSeatId, sourceCard, card, seat) {
  return target.where === undefined || matchesObject({ seats, turnState, bindings: target.whereBindings ?? {}, subject: null,
    stackObject: { controllerSeatId, sourceCardId: sourceCard?.id ?? target.whereSourceCardId, cardSnapshot: sourceCard } }, card, seat, target.where)
}

const SPELL_TARGETING_FORMS = Object.freeze({
  you: { player: 'you' },
  player: { player: 'any' },
  creature: { card: { creature: true } },
  creatureYouControl: { card: { creature: true, yours: true } },
  permanentYouControl: { card: { yours: true } },
  youOrPermanentYouControl: { player: 'you', card: { yours: true } },
  enchantment: { card: { type: 'Enchantment' } },
  source: { card: { source: true } },
  // B17: "that targets a land you control", "that targets you or a creature you control".
  landYouControl: { card: { type: 'Land', yours: true } },
  youOrCreatureYouControl: { player: 'you', card: { creature: true, yours: true } },
  // P6.4D: Fugitive Droid ("that targets an artifact or creature you control").
  artifactOrCreatureYouControl: { card: { anyTypes: ['Artifact', 'Creature'], yours: true } },
})

// B17: `requireStackTargeting`: one of the targets of the spell or ability (an
// activated or triggered one too) is of the form. An ability whose targets list
// isn't filled names them in its instructions.
function stackObjectTargets(seats, turnState, stackObject, formName, controllerSeatId, sourceCard) {
  const targets = stackObject.targets?.length ? stackObject.targets : inferTargetsFromInstructions(stackObject.instructions ?? [])
  return spellTargets(seats, turnState, { ...stackObject, targets }, formName, controllerSeatId, sourceCard, true)
}

function spellTargets(seats, turnState, stackObject, formName, controllerSeatId, sourceCard, anyKind = false) {
  const form = SPELL_TARGETING_FORMS[formName]
  if (!form || stackObject.kind !== 'spell' && !anyKind) return false
  return (stackObject.targets ?? []).some((spellTarget) => {
    if (Number.isSafeInteger(spellTarget.seatId) && typeof spellTarget.cardId !== 'string') {
      return form.player === 'any' || form.player === 'you' && spellTarget.seatId === controllerSeatId
    }
    if (typeof spellTarget.cardId !== 'string' || !form.card) return false
    if (form.card.source) return spellTarget.cardId === sourceCard?.id
    const found = findBattlefieldCard(seats, spellTarget.cardId)
    if (!found) return false
    const characteristics = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
    const typeLine = (characteristics.typeLine ?? found.card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
    return (!form.card.yours || found.seat.id === controllerSeatId)
      && (!form.card.creature || isCreature(found.card, characteristics))
      && (!form.card.type || new RegExp(`\\b${form.card.type}\\b`, 'i').test(typeLine))
      && (!form.card.anyTypes || form.card.anyTypes.some((type) => new RegExp(`\\b${type}\\b`, 'i').test(typeLine)))
  })
}

// TG7 / RV37: an ability's source has a card type ("an activated ability from an
// artifact source"): the permanent as it is now, or, once it has left the
// battlefield, as it last existed (113.7a; the stack object's snapshot).
// With `requirePermanent` (CR 109.2, e.g. Interdict: "from an artifact, creature,
// enchantment, or land"), the ability must come from a permanent on the battlefield
// (not cycling or an ability activated from hand/graveyard/exile).
function abilitySourceIsPermanent(seats, stackObject) {
  if (typeof stackObject?.sourceZone === 'string') return stackObject.sourceZone === 'battlefield'
  return typeof stackObject?.sourceCardId === 'string' && Boolean(findBattlefieldCard(seats, stackObject.sourceCardId))
}

function abilitySourceFrontTypes(seats, turnState, stackObject) {
  const found = typeof stackObject.sourceCardId === 'string' ? findBattlefieldCard(seats, stackObject.sourceCardId) : null
  const typeLine = found
    ? deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState).typeLine ?? found.card.type_line
    : stackObject.cardSnapshot?.type_line
  return String(typeLine ?? '').split(/\s+[—-]\s+/, 1)[0]
}

function abilitySourceHasType(seats, turnState, stackObject, type) {
  const frontTypes = abilitySourceFrontTypes(seats, turnState, stackObject)
  const types = Array.isArray(type) ? type : [type]
  return types.some((entry) => entry === 'ArtifactOrEnchantment'
    ? /\b(?:Artifact|Enchantment)\b/i.test(frontTypes)
    : new RegExp(`\\b${entry}\\b`, 'i').test(frontTypes))
}

function abilitySourceIsNoncreature(seats, turnState, stackObject) {
  return !/\bCreature\b/i.test(abilitySourceFrontTypes(seats, turnState, stackObject))
}

function abilitySourceIsColorless(seats, turnState, stackObject) {
  const found = typeof stackObject?.sourceCardId === 'string' ? findBattlefieldCard(seats, stackObject.sourceCardId) : null
  const srcCard = found?.card ?? stackObject?.cardSnapshot
  if (!srcCard) return false
  const ch = deriveCardCharacteristics(srcCard, turnState?.continuousEffects ?? [], seats, turnState)
  const colors = ch?.colors ?? srcCard.colors ?? []
  return colors.length === 0
}

function abilitySourceIsOtherLegendaryNonCommander(seats, turnState, stackObject, sourceCard) {
  if (!stackObject || !['activatedAbility', 'triggeredAbility'].includes(stackObject.kind)) return false
  if (typeof stackObject.sourceCardId === 'string' && stackObject.sourceCardId === sourceCard?.id) return false
  const found = typeof stackObject.sourceCardId === 'string' ? findBattlefieldCard(seats, stackObject.sourceCardId) : null
  const srcCard = found?.card ?? stackObject.cardSnapshot
  if (!srcCard) return false
  const ch = deriveCardCharacteristics(srcCard, turnState?.continuousEffects ?? [], seats, turnState)
  const front = String(ch?.typeLine ?? srcCard.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  if (!/\bLegendary\b/i.test(front)) return false
  if (srcCard.isCommander === true || (seats ?? []).some((s) => (s.commanderIds ?? []).includes(srcCard.id))) return false
  return true
}

function stackObjectTargetsSinglePermanentOrPlayer(seats, stackObject) {
  const targets = stackObject?.targets ?? []
  const distinct = new Set()
  for (const t of targets) {
    if (typeof t.cardId === 'string') {
      if (!findBattlefieldCard(seats, t.cardId)) return false
      distinct.add(`c:${t.cardId}`)
    } else if (Number.isSafeInteger(t.seatId)) {
      distinct.add(`s:${t.seatId}`)
    } else {
      return false
    }
  }
  return distinct.size === 1
}


export function isLegalStackObjectTarget(seats, turnState, target, controllerSeatId, sourceCard = null, sourceKind = null, isLegalTargetFn = null) {
  if (typeof target.stackObjectId === 'string') {
    // `requireStackKinds`: the kinds of stack object the target may be
    // ('spell', 'activatedAbility', 'triggeredAbility'), as in "counter target
    // spell, activated ability, or triggered ability". Without it, a spell.
    const stackKinds = Array.isArray(target.requireStackKinds) ? target.requireStackKinds : null
    const stackObject = bestowedStackObject((turnState.stack ?? []).find((item) =>
      item.id === target.stackObjectId
      && (stackKinds ? stackKinds.includes(item.kind)
        : item.kind === 'spell' || target.requireTriggeredAbility === true
        && item.kind === 'triggeredAbility'
        || target.requireActivatedOrTriggeredAbility === true
          && ['activatedAbility', 'triggeredAbility'].includes(item.kind))))
    const stackTypeLine = typeof stackObject?.cardSnapshot?.type_line === 'string'
      ? stackObject.cardSnapshot.type_line : ''
    const stackCardTypes = new Set(stackTypeLine.split(/\s+[—-]\s+/, 1)[0].split(/\s+/))
    // With several kinds allowed, the spell filters below describe the
    // spells; an ability of an allowed kind is not checked against them.
    // CT1: "a spell (or ability) with a single target": it has exactly one
    // target. With `requireSpellTargeting` too, that target is of the form
    // ("that targets only a player", "that targets only this creature").
    const singleTarget = target.requireSingleTarget !== true || Boolean(stackObject)
      && (stackObject.targets?.length ? stackObject.targets
        : inferTargetsFromInstructions(stackObject.instructions ?? [])).length === 1
    const stackTargetsList = stackObject
      ? (stackObject.targets?.length ? stackObject.targets : inferTargetsFromInstructions(stackObject.instructions ?? []))
      : []
    const hasAtLeastOneTarget = target.requireHasTargets !== true || stackTargetsList.length >= 1
    const notTargetedBySameName = target.requireNotTargetedBySameName !== true || !((turnState.stack ?? []).some((other) => {
      if (!other || other.kind === 'spell' || other.sourceCardId === sourceCard?.id) return false
      const otherName = other.cardSnapshot?.name ?? ''
      if (!sourceCard?.name || otherName !== sourceCard.name) return false
      return other.targetStackObjectId === stackObject?.id
        || (Array.isArray(other.targets) && other.targets.some((t) => t?.stackObjectId === stackObject?.id))
    }))
    if (stackObject && stackKinds && stackObject.kind !== 'spell') {
      return (target.requireController !== true || stackObject.controllerSeatId === controllerSeatId) && singleTarget && hasAtLeastOneTarget && notTargetedBySameName
        // V9A: a spell or ability an opponent controls.
        && (target.requireOpponentControlled !== true || stackObject.controllerSeatId !== controllerSeatId)
        && (target.requireLoyaltyAbility !== true || stackObject.isLoyaltyAbility === true)
        && (target.requireAbilitySourcePermanent !== true
          || abilitySourceIsPermanent(seats, stackObject))
        && (target.requireAbilitySourceType === undefined
          || abilitySourceHasType(seats, turnState, stackObject, target.requireAbilitySourceType))
        && (target.requireAbilitySourceNoncreature !== true
          || abilitySourceIsNoncreature(seats, turnState, stackObject))
        && (target.requireAbilitySourceColorless !== true
          || abilitySourceIsColorless(seats, turnState, stackObject))
        && (target.requireFromOtherLegendaryNonCommander !== true
          || abilitySourceIsOtherLegendaryNonCommander(seats, turnState, stackObject, sourceCard))
        && (target.requireTargetsSinglePermanentOrPlayer !== true
          || stackObjectTargetsSinglePermanentOrPlayer(seats, stackObject))
        && (target.requireSpellTargeting === undefined || target.requireSingleTarget === true
          && spellTargets(seats, turnState, stackObject, target.requireSpellTargeting, controllerSeatId, sourceCard, true))
        && (target.requireStackTargeting === undefined
          || stackObjectTargets(seats, turnState, stackObject, target.requireStackTargeting, controllerSeatId, sourceCard))
    }
    return Boolean(stackObject && singleTarget && hasAtLeastOneTarget && notTargetedBySameName
      && (target.requireController !== true || stackObject.controllerSeatId === controllerSeatId)
      && (target.requireOpponentControlled !== true || stackObject.controllerSeatId !== controllerSeatId)
      && (target.requireTriggeredAbility !== true || stackObject.kind === 'triggeredAbility')
      && (target.requireActivatedOrTriggeredAbility !== true
        || ['activatedAbility', 'triggeredAbility'].includes(stackObject.kind))
      && (target.requireLegendarySpell !== true
        || /\bLegendary\b/i.test(stackTypeLine.split(/\s+[—-]\s+/, 1)[0]))
      && (target.requirePermanentSpell !== true
        || stackObject.kind === 'spell' && Boolean(stackObject.permanentType))
      && (target.requireInstantOrSorcery !== true
        || /\b(?:Instant|Sorcery)\b/i.test(stackObject.cardSnapshot?.type_line ?? ''))
      && (target.requireInstantOrAuraTargetingControllerPermanent !== true
        || /\b(?:Instant|Aura)\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
          && (stackObject.targets ?? []).some((spellTarget) =>
            typeof spellTarget.cardId === 'string'
            && typeof isLegalTargetFn === 'function'
            && isLegalTargetFn(seats, turnState, {
              ...spellTarget,
              requirePermanent: true,
              requireController: true,
            }, controllerSeatId, sourceCard)))
      && (target.requireSpellTargeting === undefined
        || spellTargets(seats, turnState, stackObject, target.requireSpellTargeting, controllerSeatId, sourceCard))
      && (target.requireStackTargeting === undefined
        || stackObjectTargets(seats, turnState, stackObject, target.requireStackTargeting, controllerSeatId, sourceCard))
      && (target.requireNoncreatureSpell !== true
        || !/\bCreature\b/i.test(stackObject.cardSnapshot?.type_line ?? ''))
      && (target.requireCreatureSpell !== true
        || /\bCreature\b/i.test(stackObject.cardSnapshot?.type_line ?? ''))
      && (target.requireCreatureOrPlaneswalkerSpell !== true
        || /\b(?:Creature|Planeswalker)\b/i.test(stackObject.cardSnapshot?.type_line ?? ''))
      && (target.requireNotCastFromOwnersHand !== true
        || isSpellNotCastFromOwnersHand(stackObject))
      && (target.requireCastFromGraveyard !== true
        || ['graveyard', 'graveyardPermission', 'escape', 'flashback', 'jumpStart', 'retrace', 'aftermath', 'harmonize', 'beamMeUp', 'disturb', 'mayhem'].includes(stackObject.castOriginZone ?? stackObject.castFromZone ?? stackObject.sourceZone))
      && (target.requireNotCast !== true
        || isSpellNotCast(stackObject))
      && (target.requireTriggeredAbilityOrColorlessSpell !== true
        || stackObject.kind === 'triggeredAbility'
        || (stackObject.kind === 'spell' && (!Array.isArray(stackObject.cardSnapshot?.colors) || stackObject.cardSnapshot.colors.length === 0)))
      && (target.requireFromOtherLegendaryNonCommander !== true
        || abilitySourceIsOtherLegendaryNonCommander(seats, turnState, stackObject, sourceCard))
      && (target.requireTargetsSinglePermanentOrPlayer !== true
        || stackObjectTargetsSinglePermanentOrPlayer(seats, stackObject))
      && (target.requireSpellColor === undefined
        || stackObject.kind === 'spell'
          && Array.isArray(stackObject.cardSnapshot?.colors)
          && stackObject.cardSnapshot.colors.includes(target.requireSpellColor))
      && (target.requireAnySpellType === undefined
        || Array.isArray(target.requireAnySpellType)
          && target.requireAnySpellType.some((type) => stackCardTypes.has(type)))
      // "Counter target spell with mana value 4 or greater / multicolored spell /
      // spell an opponent controls" (CS1): an object filter on the spell's card,
      // with its mana value on the stack (X counted, 202.3e).
      && (target.where === undefined
        || stackObject.kind === 'spell' && matchesTargetWhere(seats, turnState, target, controllerSeatId, sourceCard,
          spellCardOnStack(stackObject), seats.find((seat) => seat.id === stackObject.controllerSeatId)))
      && (target.requireSinglePlayerTargetingController !== true
        || stackObject.kind === 'spell'
          && stackObject.targets?.length === 1
          && (stackObject.targets[0].seatId ?? stackObject.targets[0].targetSeatId)
            === controllerSeatId)
      && (target.requireSinglePermanentOrPlayerTarget !== true
        || stackObject.kind === 'spell'
          && stackTargetsList.length === 1
          && (Number.isSafeInteger(stackTargetsList[0]?.seatId)
            || (typeof stackTargetsList[0]?.cardId === 'string' && !stackTargetsList[0]?.zone && Boolean(findBattlefieldCard(seats, stackTargetsList[0].cardId)))))
      && (!Number.isSafeInteger(target.requireCastOrderThisTurn)
        || (stackObject.kind === 'spell' && stackObject.spellCopy !== true
          && stackObject.castOrderThisTurn === target.requireCastOrderThisTurn)))
  }
  return false
}

export function isLegalZoneCardTarget(seats, turnState, target, controllerSeatId, sourceCard = null, sourceKind = null, isLegalTargetFn = null) {
  if (target.zone === 'graveyard' || target.zone === 'exile'
    || target.zone === 'battlefieldOrExile' || target.zone === 'graveyardOrExile'
    || target.zone === 'battlefieldOrGraveyard' || target.zone === 'battlefieldOrStack'
    || target.zone === 'stackOrBattlefieldOrGraveyard') {
    if (target.zone === 'graveyard') {
      if (seats.some((seat) => (seat.battlefieldCards ?? []).some((card) =>
        isPermanentActiveFaceUp(card)
        && cardHasRule(card, 'preventsGraveyardCardTargeting', seats, turnState) === true))) return false
      const owner = seats.find((seat) => seat.graveyardCards?.some((card) => card.id === target.cardId))
      // "Cards in graveyards can't be the targets of spells or abilities" (ST4).
      if (owner && getPlayerStatics(seats, turnState, owner.id).graveyardCardsCantBeTargeted) return false
      const card = owner?.graveyardCards.find((item) => item.id === target.cardId)
      if (card && hasTomikLandProtection(seats, turnState, controllerSeatId, card, card.type_line, cardHasRule, hasLostAllAbilities)) return false
      return Boolean(owner && card
        && card.isToken !== true
        && (target.excludeSourceCard !== true || card.id !== sourceCard?.id)
        && (target.requireCreature !== true || /\bCreature\b/i.test(card.type_line ?? ''))
        && (target.requireNoncreature !== true || !/\bCreature\b/i.test(card.type_line ?? ''))
        && (target.requireNonlegendary !== true || !/\bLegendary\b/i.test(String(card.card_faces?.[0]?.type_line ?? card.type_line ?? '').split('//', 1)[0]))
        && (target.requireCreatureOrArtifact !== true
          || /\b(?:Creature|Artifact)\b/i.test(card.type_line ?? ''))
        && (target.requireCreatureOrVehicle !== true
          || /\b(?:Creature|Vehicle)\b/i.test(card.type_line ?? ''))
        && (!Number.isSafeInteger(target.requireManaValueAtMost)
          || Number.isFinite(card.cmc) && card.cmc <= target.requireManaValueAtMost)
        && (target.requireManaValue === undefined
          || Number.isFinite(card.cmc) && card.cmc === target.requireManaValue)
        && (!Number.isSafeInteger(target.requireManaValueAtLeast)
          || Number.isFinite(card.cmc) && card.cmc >= target.requireManaValueAtLeast)
        && (target.requireArtifact !== true || /\bArtifact\b/i.test(card.type_line ?? ''))
        && (target.requirePlaneswalker !== true || /\bPlaneswalker\b/i.test(card.type_line ?? ''))
        && (target.requireEnchantment !== true || /\bEnchantment\b/i.test(card.type_line ?? ''))
        && (target.requireInstantOrSorcery !== true || /\b(?:Instant|Sorcery)\b/i.test(card.type_line ?? ''))
        && (target.requireSorcery !== true || /\bSorcery\b/i.test(card.type_line ?? ''))
        && (target.requirePermanentCard !== true
          || /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(card.type_line ?? ''))
        && (target.requireLandGraveyardFilter === undefined
          || matchesLandGraveyardFilter(card, target.requireLandGraveyardFilter))
        && (target.requireController !== true || owner.id === controllerSeatId)
        // CR 400.7: a card that was on the battlefield in the meantime is a new object.
        && (!Number.isSafeInteger(target.targetBattlefieldExits) || (card.battlefieldExits ?? 0) === target.targetBattlefieldExits)
        && (!Number.isSafeInteger(target.requireGraveyardOwnerSeatId)
          || owner.id === target.requireGraveyardOwnerSeatId)
        && (target.requireOpponentControlled !== true && target.requireOpponent !== true || owner.id !== controllerSeatId)
        && (target.requireCorruptedOpponent !== true || (owner.id !== controllerSeatId && (owner.poisonCounters ?? 0) >= 3))
        && (target.requireManaValueLessThanSourceLoyalty !== true
          || (Number.isFinite(card.cmc) && card.cmc < getCounterAmount(sourceCard, 'loyalty')))
        && (typeof target.requireExactCardName !== 'string'
          || String(card.name ?? '').trim().toLowerCase() === target.requireExactCardName.trim().toLowerCase())
        && (target.requireManaValueLessThanX !== true
          || (Number.isFinite(card.cmc) && Number.isSafeInteger(sourceCard?.announcedX) && card.cmc < sourceCard.announcedX))
        && (target.requireEnteredGraveyardThisTurn !== true
          || wasCardPutIntoGraveyardThisTurn(turnState, card.id))
        && (target.maxManaValueWatcher !== 'lifeLostThisTurn'
          || (Number.isFinite(card.cmc) && card.cmc <= Math.max(0, turnState?.lifeLostBySeatThisTurn?.[controllerSeatId] ?? 0)))
        && matchesTargetWhere(seats, turnState, target, controllerSeatId, sourceCard, card, owner))
    }
    if (target.zone === 'exile') {
      const owner = seats.find((seat) => (seat.exileCards ?? [])
        .some((card) => card.id === target.cardId))
      const card = owner?.exileCards?.find((item) => item.id === target.cardId)
      const typeLine = card?.type_line ?? ''
      return Boolean(owner && card
        && (target.requireCreature !== true || /\bCreature\b/i.test(typeLine))
        && (target.requireExiledWithSourceCard !== true
          || card.exiledWithCardId === sourceCard?.id)
        && (target.requireFaceUp !== true || !isFaceDownInExile(card))
        && (target.requireSuspended !== true
          || ((card.isSuspended === true || card.suspendInExile === true)
            && (getCounterAmount(card, 'time') > 0 || (Number.isSafeInteger(card.timeCounters) && card.timeCounters > 0))))
        && (!Number.isSafeInteger(target.requireExileOwnerSeatId) || owner.id === target.requireExileOwnerSeatId)
        && (target.requireInstantOrSorcery !== true
        || /\b(?:Instant|Sorcery)\b/i.test(typeLine))
        && (target.requireMemoryCounterAtLeast === undefined
        || Number.isSafeInteger(card.counters?.memory)
          && card.counters.memory >= target.requireMemoryCounterAtLeast)
        && (target.requireManaValue === undefined || card.cmc === target.requireManaValue)
        && (!Number.isSafeInteger(target.requireManaValueAtLeast)
        || Number.isFinite(card.cmc) && card.cmc >= target.requireManaValueAtLeast)
        && (!Number.isSafeInteger(target.requireManaValueAtMost)
        || Number.isFinite(card.cmc) && card.cmc <= target.requireManaValueAtMost)
        && (target.requireController !== true || owner.id === controllerSeatId)
        && (target.requireOpponentControlled !== true && target.requireOpponent !== true || owner.id !== controllerSeatId)
        // O13R: an object filter on the exiled card ("an exiled card with flashback you own").
        && matchesTargetWhere(seats, turnState, target, controllerSeatId, sourceCard, card, owner))
    }
    // P6.3E / P6.4E: Zone-union targets (permanent/suspended, graveyard/exile, battlefield/graveyard, stack/battlefield/graveyard).
    if (target.zone === 'battlefieldOrExile' || target.zone === 'graveyardOrExile'
      || target.zone === 'battlefieldOrGraveyard' || target.zone === 'stackOrBattlefieldOrGraveyard') {
      if (target.zone === 'stackOrBattlefieldOrGraveyard') {
        const stackMatch = (turnState?.stack ?? []).find((o) => o.kind === 'spell' && (o.id === target.cardId || o.sourceCardId === target.cardId))
        if (stackMatch) {
          return isLegalTargetFn(seats, turnState, { ...target, zone: 'stack', stackObjectId: stackMatch.id, cardId: undefined, requireNonlandPermanent: undefined, requirePermanent: undefined }, controllerSeatId, sourceCard)
        }
      }
      if ((target.zone === 'battlefieldOrExile' || target.zone === 'battlefieldOrGraveyard' || target.zone === 'stackOrBattlefieldOrGraveyard')
        && findBattlefieldCard(seats, target.cardId)) {
        const bfTarget = {
          ...target,
          zone: undefined,
          ...(target.battlefieldWhere ? { where: target.battlefieldWhere } : {}),
          requireSuspended: undefined,
          battlefieldWhere: undefined,
          exileWhere: undefined,
          graveyardWhere: undefined,
        }
        return isLegalTargetFn(seats, turnState, bfTarget, controllerSeatId, sourceCard)
      }
      if ((target.zone === 'battlefieldOrExile' || target.zone === 'graveyardOrExile')
        && seats.some((seat) => (seat.exileCards ?? []).some((card) => card.id === target.cardId))) {
        const exTarget = {
          ...target,
          zone: 'exile',
          ...(target.exileWhere ? { where: target.exileWhere } : {}),
          requirePermanent: undefined,
          requireNonlandPermanent: undefined,
          requireArtifact: undefined,
          requireCreature: undefined,
          battlefieldWhere: undefined,
          exileWhere: undefined,
          graveyardWhere: undefined,
        }
        return isLegalTargetFn(seats, turnState, exTarget, controllerSeatId, sourceCard)
      }
      if ((target.zone === 'graveyardOrExile' || target.zone === 'battlefieldOrGraveyard' || target.zone === 'stackOrBattlefieldOrGraveyard')
        && seats.some((seat) => (seat.graveyardCards ?? []).some((card) => card.id === target.cardId))) {
        const gyTarget = {
          ...target,
          zone: 'graveyard',
          ...(target.graveyardWhere ? { where: target.graveyardWhere } : {}),
          requirePermanent: undefined,
          requireNonlandPermanent: undefined,
          requireSuspended: undefined,
          battlefieldWhere: undefined,
          exileWhere: undefined,
          graveyardWhere: undefined,
        }
        return isLegalTargetFn(seats, turnState, gyTarget, controllerSeatId, sourceCard)
      }
      return false
    }

    function matchesLandGraveyardFilter(card, filter) {
      const typeLine = card.type_line ?? ''
      const [typeLineTypes, subtypeLine = ''] = typeLine.split(/\s+[—-]\s+/, 2)
      const types = new Set(typeLineTypes.trim().split(/\s+/).map((type) =>
        type.toLocaleLowerCase('en')))
      const subtypes = new Set(subtypeLine.trim().split(/\s+/).map((subtype) =>
        subtype.toLocaleLowerCase('en')))
      if (filter === 'any') return card.isToken !== true
      if (filter === 'nonland') return !types.has('land')
      if (filter === 'sorcery') return types.has('sorcery')
      if (filter === 'instantOrSorcery') return types.has('instant') || types.has('sorcery')
      if (filter === 'artifact') return types.has('artifact')
      if (filter === 'artifactCreature') return types.has('artifact') && types.has('creature')
      if (filter === 'noncreatureArtifact') return types.has('artifact') && !types.has('creature')
      if (filter === 'artifactOrCreature') return types.has('artifact') || types.has('creature')
      if (filter === 'creature') return types.has('creature')
      if (filter === 'legendaryCreature') return types.has('creature')
        && /\bLegendary\b/i.test(typeLineTypes)
      if (filter === 'creatureOrVehicle') return types.has('creature') || types.has('vehicle')
      if (filter === 'enchantment') return types.has('enchantment')
      if (filter === 'land') return types.has('land')
      if (filter === 'permanent') {
        return ['artifact', 'battle', 'creature', 'enchantment', 'land', 'planeswalker']
          .some((type) => types.has(type))
      }
      if (filter === 'nonlandPermanent') {
        return !types.has('land')
          && ['artifact', 'battle', 'creature', 'enchantment', 'planeswalker']
            .some((type) => types.has(type))
      }
      if (filter === 'legendaryPermanent') {
        return /\bLegendary\b/i.test(typeLineTypes)
          && ['artifact', 'battle', 'creature', 'enchantment', 'land', 'planeswalker']
            .some((type) => types.has(type))
      }
      if (filter === 'dragonOrUgin') {
        return types.has('creature') && subtypes.has('dragon')
          || types.has('planeswalker') && subtypes.has('ugin')
      }
      if (filter === 'myr') return subtypes.has('myr')
      if (filter === 'historic') {
        return types.has('artifact') || subtypes.has('saga')
          || /\bLegendary\b/i.test(typeLineTypes)
      }
      if (filter === 'adventure') {
        return /Adventure/i.test(card.oracle_text ?? '')
          || card.card_faces?.some((face) => /Adventure/i.test(face.type_line ?? ''))
      }
      if (filter === 'batLizardRatSquirrel') {
        return ['bat', 'lizard', 'rat', 'squirrel'].some((subtype) => subtypes.has(subtype))
      }
      if (filter === 'zombie') return subtypes.has('zombie')
      return false
    }
    return false
  }
  return null
}
