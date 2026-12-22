import { cardHasRule, getCardSpell, getPlayerStatics } from '../card-rules.mjs'
import { normalizeSpell } from '../engine/card-definition.mjs'
import { libraryTopCastPermissions, paysForPermission, xSetByAlternativeCost } from '../engine/spell-cast-helpers.mjs'
import { getGrantedWebSlingingCost, isGraveyardAbilitiesRemoved } from '../engine/domains/ability-grants-and-emblems.mjs'
import { cardHasEffectiveMadness, getGrantedAltKeywordCost } from '../engine/domains/casting-and-spells.mjs'
import { auguryUnusedCardTypes } from '../engine/domains/choices-and-players.mjs'
import { didNonZombieCreatureDieThisTurn, hasTimelineCullerWarpFromGraveyard } from '../engine/domains/combat-and-damage-shields.mjs'
import { canUseMoreThanMeetsTheEye, isGraveyardCastPermissionActive } from '../engine/domains/multiface-and-rooms.mjs'
import { getGrantedHarmonizeCost } from '../engine/domains/trigger-and-counter-statics.mjs'
import { escapeCostOptions, preferredCost } from '../engine/exile-and-escape-helpers.mjs'
import { exilePlayStatic } from '../engine/exile-play-statics.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { withEntwineCostParts } from '../engine/keyword-action-costs.mjs'
import { evaluateCondition } from '../engine/quantities.mjs'
import { getGrantedBeamMeUp } from '../engine/damage-history.mjs'
import { graveyardCastStatic, sideboardPlayStatic } from './graveyard-cast-statics.mjs'
import { isModalPermanentBack, modalBackCost, modalBackView } from '../faces/modal-faces.mjs'
import { hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { deriveCardCharacteristics, effectSourceEntry, hasCreatureSubtype, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { graveyardKeywordGrants, matchingSelfCastFromZone } from './cast-permissions.mjs'
import { transformedFaceSpell } from '../faces/face-transitions.mjs'
import { modalBackFaceSpell, resolveCastZoneCardAndRestrictions } from './cast-zone-lookup.mjs'
import { getCardFaceTypeLine } from './shared.mjs'

export function resolveCastSourceAndPermissions(ctx) {
  const { actorSeatId, seats, turnState } = ctx
  let { choices, definition } = ctx
  definition = normalizeSpell(definition)
  choices = withEntwineCostParts(definition, choices)

  const zoneLookup = resolveCastZoneCardAndRestrictions(ctx, definition, choices)
  if (!zoneLookup.ok) return zoneLookup
  const {
    adventureFace,
    adventureFaceIndex,
    battlefieldArtifacts,
    borderpostAlternate,
    card,
    castZone,
    castsPrepareCopy,
    castsSpellFace,
    effectCastOffer,
    exileIndex,
    explorationBroodshipSource,
    fromExileZone,
    fromGraveyardZone,
    graveyardCastZones,
    graveyardIndex,
    graveyardOwner,
    handIndex,
    handOwner,
    isGraveyardCast,
    isPanglacialCast,
    landImpulseExileLocation,
    libraryTopIndex,
    modalSpellFace,
    offerIsCommand,
    offerOwner,
    offerZoneCards,
    offerZoneIndex,
    opponentLibraryTopOwner,
    seat,
    sourceZone,
    spellCastOrigin,
    vengeanceSpellFace,
    whispersteelPermission,
    wishingWellPermission,
    zoneCard,
  } = zoneLookup

  const libraryTopPermissions = sourceZone === 'libraryTop' && !opponentLibraryTopOwner ? libraryTopCastPermissions(seats, turnState, seat, card) : null
  if (libraryTopPermissions && !libraryTopPermissions.unconditional && libraryTopPermissions.grants.length === 0) {
    return { ok: false, error: 'This card has no supported permission to be cast from the top of your library.' }
  }
  const nextSpellImprovisePermission = (turnState.nextSpellImprovisePermissions ?? [])
    .some((permission) =>
      permission.controllerSeatId === actorSeatId
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  const nextSpellConvokePermission = (turnState.nextSpellConvokePermissions ?? [])
    .some((permission) =>
      permission.controllerSeatId === actorSeatId
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  const castFaceTypeLine = definition.face.adventure === true ? adventureFace?.type_line ?? ''
    : getCardFaceTypeLine(card, definition.face.split === true ? definition.face.splitIndex : 0) ?? ''
  const nextSpellUncounterablePermission = (turnState.nextSpellUncounterablePermissions ?? [])
    .some((permission) =>
      permission.controllerSeatId === actorSeatId
      && (permission.spellType !== 'Creature' || /\bCreature\b/i.test(castFaceTypeLine))
      && (permission.spellType !== 'InstantOrSorcery' || /\b(?:Instant|Sorcery)\b/i.test(castFaceTypeLine))
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  const nextSpellAnyTypeManaPermission =
    (turnState.nextSpellAnyTypeManaPermissions ?? []).find((permission) =>
      permission.controllerSeatId === actorSeatId
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  const nextSpellAffinityPermission =
    (turnState.nextSpellAffinityPermissions ?? []).find((permission) =>
      permission.controllerSeatId === actorSeatId
      && (permission.spellType !== 'Noncreature' || !/\bCreature\b/i.test(card.type_line ?? ''))
      && permission.grantedAtTurnNumber === turnState.turnNumber)
  if (choices.moreThanMeetsTheEye !== undefined
    && typeof choices.moreThanMeetsTheEye !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast this card with More Than Meets the Eye.' }
  }
  const moreThanMeetsTheEye = choices.moreThanMeetsTheEye === true
  if (choices.modalBackFace !== undefined && typeof choices.modalBackFace !== 'boolean') {
    return { ok: false, error: 'Choose whether to cast the back face.' }
  }
  const modalBackFace = choices.modalBackFace === true
  if (modalBackFace && (!['hand', 'commander', 'effect', 'landImpulse', 'ubaMask', 'airbend'].includes(sourceZone) || effectCastOffer?.transformed === true
    || !isModalPermanentBack(card) || !modalBackCost(card))) {
    return { ok: false, error: 'That card has no back face that can be cast.' }
  }
  const castTransformedFace = sourceZone === 'disturb' || moreThanMeetsTheEye || modalBackFace || effectCastOffer?.transformed === true
  if (moreThanMeetsTheEye && !canUseMoreThanMeetsTheEye(card, definition, sourceZone, choices, effectCastOffer)) {
    return { ok: false, error: 'That card has no supported More Than Meets the Eye face and cost.' }
  }
  if (castTransformedFace) {
    const otherOptionalChoices = [
      choices.morph,
      choices.disguise,
      choices.prototype,
      choices.evoke,
      choices.blitz,
      choices.dash,
      choices.overload,
      choices.awaken,
      choices.bestow,
    ]
    if (otherOptionalChoices.some((choice) => choice === true)) {
      return { ok: false, error: 'A transformed-face cast cannot use another alternate cost.' }
    }
  }
  const grantedMayhem = sourceZone === 'mayhem' && graveyardKeywordGrants(seats, turnState, card, 'mayhem').length > 0
  if (sourceZone === 'mayhem' && (!(turnState.discardedCardIdsThisTurn ?? []).includes(card.id)
    || (!grantedMayhem && (!card.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'mayhem')
      || !definition.castOptions.mayhem))
    || (grantedMayhem && !definition.castOptions.mayhem && definition.cost.noMana === true))) {
    return { ok: false, error: 'That card is not available to cast with Mayhem this turn.' }
  }
  const requiredGraveyardKeyword = {
    graveyard: 'Flashback',
    aftermath: 'Aftermath',
    escape: 'Escape',
    jumpStart: 'Jump-start',
    retrace: 'Retrace',
    harmonize: 'Harmonize',
    beamMeUp: 'Beam me up',
    disturb: 'Disturb',
  }[sourceZone]
  if ((requiredGraveyardKeyword || sourceZone === 'mayhem')
    && isGraveyardAbilitiesRemoved(seats, turnState, { cardHasRule, hasLostAllAbilities })) {
    return { ok: false, error: 'Cards in graveyards have lost all abilities.' }
  }
  const grantedWsCost = getGrantedWebSlingingCost(seats, turnState, actorSeatId, card, { cardHasRule, hasLostAllAbilities })
  if (grantedWsCost && !(definition.alternativeCosts ?? []).some((c) => c.id === 'webSlinging')) {
    definition = {
      ...definition,
      alternativeCosts: [
        ...(definition.alternativeCosts ?? []),
        { id: 'webSlinging', parts: [{ mana: grantedWsCost }, { returnToHand: { filter: { types: ['Creature'], tapped: true }, count: 1 } }] },
      ],
    }
  }
  if (definition.chooseCreatureTypeBeholdTwo === true && choices.celestialReunionType !== undefined) {
    const chosenType = typeof choices.celestialReunionType === 'string' ? choices.celestialReunionType.trim() : ''
    const beheldIds = Array.isArray(choices.beheldCardIds) ? choices.beheldCardIds : []
    if (!chosenType || beheldIds.length !== 2 || new Set(beheldIds).size !== 2) {
      return { ok: false, error: 'Choose a creature type and behold two distinct creatures of that type.' }
    }
    const typeRe = new RegExp(`\\b${chosenType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
    for (const id of beheldIds) {
      const bf = (seat.battlefieldCards ?? []).find((c) => c.id === id)
      const hd = !bf ? (seat.handCards ?? []).find((c) => c.id === id && c.id !== card.id) : null
      const candidate = bf ?? hd
      if (!candidate) return { ok: false, error: 'Each beheld creature must be one you control or a card in your hand.' }
      const tl = bf ? deriveCardCharacteristics(bf, turnState.continuousEffects ?? [], seats, turnState).typeLine : (hd.type_line ?? '')
      const isMatch = /\bCreature\b/i.test(tl) && (typeRe.test(tl) || (candidate.keywords ?? []).some((k) => typeof k === 'string' && k.toLowerCase() === 'changeling'))
      if (!isMatch) return { ok: false, error: `Each beheld card must be a ${chosenType} creature.` }
    }
  }
  const indomitableGraveyardCastPermission = sourceZone === 'graveyard'
    && cardHasRule(card, 'mayCastFromGraveyardWithThreeTappedPiratesOrVehicles') === true
    && (seat.battlefieldCards ?? []).filter((permanent) => {
      if ((permanent.rotation ?? 0) === 0) return false
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      return hasCreatureSubtype(permanent, 'Pirate', characteristics)
        || /\bVehicle\b/i.test(characteristics.typeLine ?? '')
    }).length >= 3
  const cardHasCyclingAbility = (card.keywords ?? []).some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en').startsWith('cycling'))
    || /(?:^|\n)[^{\n]*(?:\{[^}\n]+\})?:\s*Cycling(?:\s|$)/i.test(card.oracle_text ?? '')
    || (card.card_faces ?? []).some((face) =>
      /(?:^|\n)[^{\n]*(?:\{[^}\n]+\})?:\s*Cycling(?:\s|$)/i.test(face.oracle_text ?? ''))
  const abandonedSarcophagusPermission = sourceZone === 'graveyard'
    && cardHasCyclingAbility
    && battlefieldArtifacts.some((permanent) =>
      cardHasRule(permanent, 'allowsCastingSpellsWithCyclingFromGraveyard') === true)
  const selfCastZonePermission = matchingSelfCastFromZone(seats, turnState, card, actorSeatId, sourceZone, definition)
  if (selfCastZonePermission?.mutateOnly === true && choices.mutate !== true) {
    return { ok: false, error: 'You may cast this card from that zone only using its mutate ability.' }
  }
  if (sourceZone === 'exile' && !selfCastZonePermission) {
    return { ok: false, error: 'That card is not available to cast from exile.' }
  }
  const sideboardPlayerEffect = sourceZone === 'sideboard' && hasPlayerEffect(turnState, 'playFromOutsideGame', actorSeatId)
  const staticSideboardCast = sourceZone === 'sideboard' && !sideboardPlayerEffect
    ? sideboardPlayStatic(seats, turnState, card, actorSeatId, false) : null
  if (sourceZone === 'sideboard' && !sideboardPlayerEffect && !staticSideboardCast) {
    return { ok: false, error: 'You do not have permission to play a card from outside the game this turn.' }
  }
  const flashbackGrants = sourceZone === 'graveyard' && !selfCastZonePermission
    ? graveyardKeywordGrants(seats, turnState, card, 'flashback') : []
  const explicitFlashbackGrant = flashbackGrants.findLast((grant) => grant.manaCost !== undefined) ?? null
  const grantedFlashbackPermission = sourceZone === 'graveyard' && !selfCastZonePermission
    && (definition.castOptions.flashback === undefined && flashbackGrants.length > 0 || explicitFlashbackGrant !== null)
  if (grantedFlashbackPermission) {
    const grantedCost = explicitFlashbackGrant?.manaCost ?? (definition.cost.mana ?? { generic: 0 })
    definition = { ...definition, castOptions: { ...definition.castOptions, flashback: { ...grantedCost } } }
  }
  const grantedRetracePermission = sourceZone === 'retrace'
    && !(definition.castOptions.retrace && card.keywords?.some((keyword) => typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en') === 'retrace'))
    && graveyardKeywordGrants(seats, turnState, card, 'retrace').length > 0
  if (grantedRetracePermission) definition = { ...definition, castOptions: { ...definition.castOptions, retrace: true } }
  const grantedJumpStartPermission = sourceZone === 'jumpStart'
    && !(definition.castOptions.jumpStart && card.keywords?.some((keyword) => typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en') === 'jump-start'))
    && graveyardKeywordGrants(seats, turnState, card, 'jumpStart').length > 0
  if (grantedJumpStartPermission) definition = { ...definition, castOptions: { ...definition.castOptions, jumpStart: true } }
  const grantedGraveyardSneak = sourceZone === 'graveyard' && choices.sneak === true
    ? getGrantedAltKeywordCost(seats, turnState, actorSeatId, card, 'sneak', { zone: 'graveyard', spell: definition })
    : null
  const graveyardBestowPermission = sourceZone === 'graveyard' && choices.bestow === true
    && definition?.castOptions?.castBestowFromGraveyard === true
  const graveyardBlitzPermission = sourceZone === 'graveyard' && choices.blitz === true
    && definition?.castOptions?.castBlitzFromGraveyard === true
  const graveyardWarpPermission = sourceZone === 'graveyard' && choices.warp === true
    && (definition?.traits?.warpFromGraveyard === true || definition?.permanent?.warpFromGraveyard === true || hasTimelineCullerWarpFromGraveyard(card, cardHasRule))
  const undeadSprinterGraveyardPermission = sourceZone === 'graveyard'
    && (definition?.traits?.castFromGraveyardIfNonZombieDied === true || definition?.permanent?.castFromGraveyardIfNonZombieDied === true || cardHasRule(card, 'castFromGraveyardIfNonZombieDied') === true)
    && didNonZombieCreatureDieThisTurn(turnState)
  const escapeOptions = sourceZone === 'escape' && choices.escapeCostChoice === undefined
    ? escapeCostOptions(seats, turnState, card, definition, graveyardKeywordGrants(seats, turnState, card, 'escape').length > 0) : []
  const matchingEscapes = escapeOptions.filter((entry) => entry.exileCount === (choices.escapeCardIds ?? []).length)
  if (escapeOptions.some((entry) => entry.granted)) {
    const escape = preferredCost(matchingEscapes.length > 0 ? matchingEscapes : escapeOptions, (cost) => Boolean(getManaPayment(seat, cost, undefined, false, false, seats)))
    definition = { ...definition, castOptions: { ...definition.castOptions, escape: { ...escape.manaCost }, escapeExileCount: escape.exileCount } }
  }
  const bosiumStripPermission = sourceZone === 'bosiumStrip'
    && hasPlayerEffect(turnState, 'mayCastTopGraveyardSpell', actorSeatId)
    && seat.graveyardCards?.at(-1)?.id === card.id
    && /\b(?:Instant|Sorcery)\b/i.test(card.type_line ?? '')
  if (sourceZone === 'bosiumStrip' && !bosiumStripPermission) {
    return { ok: false, error: 'That card is not the top instant or sorcery card in your graveyard available through Bösium Strip.' }
  }
  const cardGraveyardCastPermission = isGraveyardCastPermissionActive(card.graveyardCastPermission, actorSeatId, turnState)
    && !(card.graveyardCastPermission?.adventureOnly === true && definition.face.adventure !== true)
  const paidForPermission = paysForPermission(definition, choices, getPlayerStatics(seats, turnState, actorSeatId).freeCastStatics)
  const staticGraveyardCast = sourceZone === 'graveyardPermission' && !cardGraveyardCastPermission
    ? graveyardCastStatic(seats, turnState, card, actorSeatId, typeof choices.graveyardPermanentType === 'string' ? choices.graveyardPermanentType : undefined,
      paidForPermission) : null
  const osteomancerGraveyardCast = sourceZone === 'graveyardPermission' && !cardGraveyardCastPermission && !staticGraveyardCast
    && /\bCreature\b/i.test(String(card.type_line ?? '').split('//', 1)[0])
    && (turnState.playerEffects ?? []).some((e) =>
      e?.kind === 'graveyardCreatureCastForageFinality'
      && e.seatId === actorSeatId
      && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState.turnNumber ?? 0)))
  const chainerGraveyardEffect = sourceZone === 'graveyardPermission' && !cardGraveyardCastPermission && !staticGraveyardCast && !osteomancerGraveyardCast
    && /\bCreature\b/i.test(String(card.type_line ?? '').split('//', 1)[0])
    ? (turnState.playerEffects ?? []).find((e) =>
      e?.kind === 'chainerGraveyardCreatureCast'
      && e.seatId === actorSeatId
      && (e.remaining ?? 0) > 0
      && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState.turnNumber ?? 0)))
    : null
  if (sourceZone === 'graveyardPermission' && !cardGraveyardCastPermission && !staticGraveyardCast && !osteomancerGraveyardCast && !chainerGraveyardEffect) {
    return { ok: false, error: 'That card is not available to cast from your graveyard this turn.' }
  }
  if (sourceZone === 'tabletDiscovery'
    && (card.tabletPlayPermission?.controllerSeatId !== actorSeatId
      || card.tabletPlayPermission?.grantedAtTurnNumber !== turnState.turnNumber)) {
    return { ok: false, error: 'That card is not available to play with Tablet of Discovery.' }
  }
  const confessionDialEscapePermission = sourceZone === 'escape'
    && card.confessionDialEscapePermission === true
    && card.confessionDialEscapeGrantedTurnNumber === turnState.turnNumber
  const grimCaptainEscapePermission = sourceZone === 'escape'
    && card.grimCaptainEscapePermission === true
    && card.grimCaptainEscapeGrantedTurnNumber === turnState.turnNumber
  const grantedBeamMeUp = sourceZone === 'beamMeUp' && !definition.castOptions.beamMeUp
    ? getGrantedBeamMeUp(seats, turnState, actorSeatId, card, { getCardSpell, cardHasRule, hasLostAllAbilities })
    : null
  if (requiredGraveyardKeyword && !indomitableGraveyardCastPermission && !selfCastZonePermission
    && !abandonedSarcophagusPermission && !bosiumStripPermission && !grantedFlashbackPermission && !grantedRetracePermission && !grantedJumpStartPermission && !grantedGraveyardSneak && !graveyardBestowPermission && !graveyardBlitzPermission && !graveyardWarpPermission && !undeadSprinterGraveyardPermission && !escapeOptions.some((entry) => entry.granted)
    && !confessionDialEscapePermission && !grimCaptainEscapePermission
    && !(sourceZone === 'aftermath' && definition.face.split === true && definition.face.aftermath === true)
    && !(vengeanceSpellFace && (sourceZone === 'graveyard' || sourceZone === 'aftermath'))
    && !(sourceZone === 'beamMeUp' && (definition.castOptions.beamMeUp || grantedBeamMeUp))
    && !(sourceZone === 'disturb' && definition.castOptions.disturb)
    && !(sourceZone === 'graveyard' && definition.castOptions.flashback)
    && !card.keywords?.some((keyword) =>
      typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en') === requiredGraveyardKeyword.toLocaleLowerCase('en'))) {
    return { ok: false, error: `That card does not have ${requiredGraveyardKeyword}.` }
  }
  const grantedHarmonizeCost = sourceZone === 'harmonize' ? getGrantedHarmonizeCost(card, turnState, getCardSpell) : null
  if (sourceZone === 'harmonize' && !definition.castOptions.harmonize && !grantedHarmonizeCost) {
    return { ok: false, error: 'That card is not available to cast with Harmonize.' }
  }
  if (sourceZone === 'beamMeUp' && (!definition.castOptions.beamMeUp && !grantedBeamMeUp
    || !/\b(?:Instant|Sorcery)\b/i.test(String(card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]))) {
    return { ok: false, error: 'That card is not available to cast with Beam me up.' }
  }
  if (sourceZone === 'disturb'
    && (!definition.castOptions.disturb || (card.card_faces?.length ?? 0) < 2)) {
    return { ok: false, error: 'That card has no supported Disturb face and cost.' }
  }
  if (castTransformedFace) definition = modalBackFace ? modalBackFaceSpell(card, definition) : transformedFaceSpell(card, definition)
  if (sourceZone === 'madness' && !cardHasEffectiveMadness(seats, turnState, seat, card)) {
    return { ok: false, error: 'That card does not have Madness.' }
  }
  if (sourceZone === 'aftermath' && !vengeanceSpellFace && (!card.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'aftermath') && definition.face.aftermath !== true
    || !definition.castOptions.aftermath || !Array.isArray(definition.effects.aftermath))) {
    return { ok: false, error: 'This card has no supported Aftermath definition.' }
  }
  if (sourceZone === 'foretell' && (card.isForetoldFaceDown !== true
    || card.foretoldBySeatId !== actorSeatId
    || !Number.isSafeInteger(card.foretoldTurnNumber)
    || turnState.turnNumber <= card.foretoldTurnNumber
    || !Number.isSafeInteger(card.foretoldCostReduction) && !card.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'foretell'))) {
    return { ok: false, error: 'That card is not available to cast with Foretell on a later turn.' }
  }
  if (sourceZone === 'warp' && ((!card.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'warp') && card.warpedGranted !== true)
    || card.ownerSeatId !== actorSeatId
    || !Number.isSafeInteger(card.warpReadyTurnNumber)
    || turnState.turnNumber < card.warpReadyTurnNumber)) {
    return { ok: false, error: 'That card is not available to cast after Warp on a later turn.' }
  }
  const landImpulsePermission = sourceZone === 'landImpulse' ? card.landImpulsePermission : null
  const auguryGroupId = landImpulsePermission?.onePerCardTypeGroupId
  const auguryAvailableTypes = auguryGroupId ? auguryUnusedCardTypes(turnState, card, auguryGroupId) : null
  if (auguryGroupId && (!auguryAvailableTypes || auguryAvailableTypes.length === 0)) {
    return { ok: false, error: `You have already cast a spell of each of ${card.name}'s card types from this effect this turn.` }
  }
  const staticExilePlay = sourceZone === 'landImpulse' && !landImpulsePermission
    ? exilePlayStatic(seats, turnState, card, actorSeatId, false, paidForPermission)
    : null
  const courtFreeExilePlay = sourceZone === 'landImpulse' && landImpulsePermission && choices.payManaForCourt !== true
    ? (() => {
      const candidate = exilePlayStatic(seats, turnState, card, actorSeatId, false, paidForPermission)
      return candidate?.courtOfLocthwainFreeCast === true ? candidate : null
    })()
    : null
  const landImpulseFreeIfMatched = landImpulsePermission?.freeIf !== undefined
    && landImpulsePermission?.controllerSeatId === actorSeatId
    && matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: landImpulsePermission.controllerSeatId, sourceCardId: landImpulsePermission.sourceCardId } },
    card, seat, landImpulsePermission.freeIf)
  const explicitFreePlayPermission = (landImpulsePermission?.free === true || landImpulseFreeIfMatched)
    && ['play', 'castNonland', 'castNoncreature'].includes(landImpulsePermission?.kind)
    && landImpulsePermission?.controllerSeatId === actorSeatId
    || staticExilePlay?.free === true
    || courtFreeExilePlay?.free === true
    || (sourceZone === 'landImpulse' && landImpulsePermission?.waterbendManaValueCost === true && landImpulsePermission?.controllerSeatId === actorSeatId)
  const wishingWellFreeCast = sourceZone === 'wishingWell' && wishingWellPermission !== null
  const freeLandPermissionCast = explicitFreePlayPermission
  if (definition?.cost.x === true && choices.xValue > 0 && (effectCastOffer?.free === true
    || effectCastOffer?.manaCost && !effectCastOffer.manaCost.x && effectCastOffer.manaCostX !== true || ['cascade', 'discover', 'airbend'].includes(sourceZone)
    || freeLandPermissionCast || wishingWellFreeCast || choices.useFreeCastStatic !== undefined && choices.useFreeCastStatic !== false)) {
    choices = { ...choices, xValue: 0 }
  }
  const costSetX = definition?.cost.x === true ? xSetByAlternativeCost(seat, definition.cost, choices.costs) : null
  if (costSetX !== null) choices = { ...choices, xValue: costSetX }
  const unboundedPlayPermission = landImpulsePermission?.kind === 'play'
    && landImpulsePermission?.duration === 'game'
    && (landImpulsePermission?.anyColorMana === true
      || landImpulsePermission?.anyTypeMana === true
      || landImpulsePermission?.allowNormalMana === true)
    && landImpulsePermission?.controllerSeatId === actorSeatId
  const landImpulseCastCountKey = typeof landImpulsePermission?.castGroup === 'string'
    ? `${actorSeatId}:group:${landImpulsePermission.castGroup}`
    : typeof landImpulsePermission?.sourceCardId === 'string'
    ? `${actorSeatId}:${landImpulsePermission.sourceCardId}`
    : null
  const landImpulseCastCount = landImpulseCastCountKey
    ? (turnState.landImpulseCastCounts ?? {})[landImpulseCastCountKey] ?? 0
    : 0
  if (sourceZone === 'landImpulse' && !staticExilePlay) {
    const permission = landImpulsePermission
    const faceTypeLine = card.card_faces?.[modalBackFace ? 1 : 0]?.type_line ?? card.type_line ?? ''
    const isInstantOrSorcery = /\b(?:Instant|Sorcery)\b/i.test(faceTypeLine) && !/\bLand\b/i.test(faceTypeLine)
    const isCreatureFace = /\bCreature\b/i.test(faceTypeLine)
    const permissionExpired = permission?.duration === 'beginningOfNextTurn'
      && turnState.activeSeatId === actorSeatId
      && turnState.turnNumber > permission.grantedAtTurnNumber
      || permission?.duration === 'endOfCurrentTurn'
        && turnState.turnNumber > permission.grantedAtTurnNumber
      || permission?.duration === 'whileYouControlSource'
        && effectSourceEntry(seats, permission)?.seat.id !== permission.controllerSeatId
      || permission?.duration === 'whileSourceOnBattlefield'
        && !effectSourceEntry(seats, permission)
      || permission?.duration === 'duringYourNextTurn'
        && (turnState.activeSeatId !== actorSeatId || turnState.turnNumber <= permission.grantedAtTurnNumber)
    const permissionConditionFailed = permission?.condition !== undefined && evaluateCondition({
      seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: permission.controllerSeatId, sourceCardId: permission.sourceCardId },
    }, permission.condition) !== true
    const permissionCardFilterFailed = permission?.cardFilter !== undefined && !matchesObject({
      seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: permission.controllerSeatId, sourceCardId: permission.sourceCardId },
    }, modalBackFace ? modalBackView(card) : card, seat, permission.cardFilter)
    if (permission?.plotted === true && (turnState.turnNumber <= permission.grantedAtTurnNumber
      || turnState.activeSeatId !== actorSeatId || !['precombatMain', 'postcombatMain'].includes(turnState.step)
      || (turnState.stack ?? []).length > 0)) {
      return { ok: false, error: 'A plotted card can be cast on a later turn, during your main phase while the stack is empty.' }
    }
    const permissionOutsideTurn = permission?.ownTurnOnly === true && turnState.activeSeatId !== actorSeatId
    if (!permission
      || permission.controllerSeatId !== actorSeatId
      || permissionExpired
      || permissionOutsideTurn
      || permissionConditionFailed
      || permissionCardFilterFailed
      || permission?.maxCasts !== undefined
        && (!Number.isSafeInteger(permission.maxCasts) || permission.maxCasts < 1
          || landImpulseCastCount >= permission.maxCasts)
      || (permission.duration === 'game'
        && !freeLandPermissionCast && !unboundedPlayPermission
        && !(['castNonland', 'castNoncreature'].includes(permission.kind)
          && (permission.allowNormalMana === true || permission.anyColorMana === true || permission.anyTypeMana === true)))
      || (permission.kind === 'castInstantSorcery' && !isInstantOrSorcery)
      || (permission.kind === 'castNoncreature' && (isCreatureFace || /\bLand\b/i.test(faceTypeLine)))
      || (permission.creatureOnly === true && !isCreatureFace)
      || (permission.fromAdventure === true && castsSpellFace)
      || (!['play', 'castInstantSorcery', 'castNonland', 'castNoncreature'].includes(permission.kind))) {
      return { ok: false, error: 'That card is not available to cast with the land permission.' }
    }
  }
  const noManaCostError = definition?.cost.noMana === true && sourceZone !== 'discover'
    && sourceZone !== 'airbend'
    && !(effectCastOffer && (effectCastOffer.free === true || effectCastOffer.manaCost))
    && !freeLandPermissionCast
    && choices.darksteelMonolithFreeCast !== true
    && choices.fistOfSunsAlternativeCost !== true
    ? `${card.name} has no mana cost and can only be cast through Suspend.` : null
  if (noManaCostError && !definition.traits?.conditionalHybridAltCost && (choices.useFreeCastStatic === false || !getPlayerStatics(seats, turnState, actorSeatId).freeCastStatics?.length)) {
    return { ok: false, error: noManaCostError }
  }
  Object.assign(ctx, { abandonedSarcophagusPermission, adventureFace, adventureFaceIndex,
    auguryAvailableTypes, auguryGroupId, battlefieldArtifacts, borderpostAlternate, card,
    cardGraveyardCastPermission, castFaceTypeLine, castTransformedFace, castZone, castsPrepareCopy,
    chainerGraveyardEffect, choices, costSetX, courtFreeExilePlay, definition, effectCastOffer, exileIndex,
    explorationBroodshipSource, freeLandPermissionCast, fromExileZone, fromGraveyardZone, grantedBeamMeUp,
    grantedGraveyardSneak, grantedHarmonizeCost, grantedJumpStartPermission, grantedMayhem,
    grantedRetracePermission, graveyardBestowPermission, graveyardBlitzPermission, graveyardCastZones,
    graveyardIndex, graveyardOwner, graveyardWarpPermission, handIndex, handOwner,
    indomitableGraveyardCastPermission, isGraveyardCast, isPanglacialCast, landImpulseCastCount,
    landImpulseCastCountKey, landImpulseExileLocation, landImpulsePermission, libraryTopIndex,
    libraryTopPermissions, modalBackFace, modalSpellFace, moreThanMeetsTheEye, nextSpellAffinityPermission,
    nextSpellAnyTypeManaPermission, nextSpellConvokePermission, nextSpellImprovisePermission,
    nextSpellUncounterablePermission, noManaCostError, offerIsCommand, offerOwner, offerZoneCards,
    offerZoneIndex, opponentLibraryTopOwner, osteomancerGraveyardCast, paidForPermission, seat,
    selfCastZonePermission, sideboardPlayerEffect, sourceZone, spellCastOrigin, staticExilePlay,
    staticGraveyardCast, staticSideboardCast, undeadSprinterGraveyardPermission, vengeanceSpellFace,
    whispersteelPermission, wishingWellFreeCast, zoneCard })
}
