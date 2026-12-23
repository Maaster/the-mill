// Canonical token creation by a rules effect: token definition and catalog
// lookup, Bloodthirst, Mirrormind Crown, Worldwalker Helm, entry counters,
// attachments, attacking tokens, and the entry events. Moved unchanged from
// the legacy `createTokens` executor; the token count is now supplied by the
// caller.

import { counterAddedEvent } from '../engine/counter-helpers.mjs'
import { randomUUID } from 'node:crypto'
import { cardHasRule, getCardRuleDefinition } from '../card-rules.mjs'
import { findBattlefieldCard, hasLostAllAbilities } from '../rules-characteristics.mjs'
import {
  applyEntryBloodthirst,
  attachEquipmentToTarget,
  bloodthirstCounterAmount,
  createCopyToken,
  findAvailableBattlefieldPosition,
  getDragonstormEntryCounterCount,
  resolveGatherSpecimensSeat,
} from '../rules-permanents.mjs'
import { applyReplacementEffects, getRuntimeArray } from '../rules-state.mjs'
import { builtTokenSpec } from '../engine/object-characteristics.mjs'
import { resolveCraftyCutpurseSeat } from '../engine/domains/layers-and-text.mjs'
import { applyFishersTalentTokenReplacement } from '../engine/domains/cost-and-static-modifiers.mjs'

// `spec` is the legacy token instruction shape (tokenName, tokenDefinition,
// targetSeatId, tapped, attacking, ...). `resolveCount()` returns
// { baseCount, count } and is called after the token and player are known.
// Returns an error message, or undefined.
export function createTokensForRules(seats, turnState, stackObject, spec, events, resolveCount) {
  const targetSeatId = Number.isSafeInteger(spec.targetSeatId)
    ? spec.targetSeatId
    : stackObject.controllerSeatId
  let seat = seats.find((item) => item.id === targetSeatId && !item.isEliminated)
  const tokensList = stackObject.cardSnapshot?.tokens
  const findRoleCatalogToken = (tokenName) => {
    if (!Array.isArray(tokensList) || typeof tokenName !== 'string') return undefined
    const match = tokenName.match(/^(.+?)\s+Role$/i)
    if (!match) return undefined
    const roleFace = match[1].trim().toLocaleLowerCase('en')
    for (const item of tokensList) {
      if (typeof item?.name !== 'string') continue
      const faces = item.name.split(/\s*\/\/\s*/).map((f) => f.trim().toLocaleLowerCase('en'))
      const faceIndex = faces.indexOf(roleFace)
      if (faceIndex === -1) continue
      const resolvedImage = faceIndex === 1 && item.backImageUrl
        ? item.backImageUrl
        : item.imageUrl
      return { ...item, imageUrl: resolvedImage ?? item.imageUrl }
    }
    return undefined
  }
  const catalogToken = tokensList?.find((item) =>
    item.name === spec.tokenName)
    ?? findRoleCatalogToken(spec.tokenName)
    ?? (typeof spec.tokenName === 'string'
      ? tokensList?.find((item) =>
        typeof item?.type_line === 'string'
        && (item.type_line.split(/\s+[—-]\s+/, 2)[1] ?? '').split(/\s+/).includes(spec.tokenName))
      : undefined)
  const definition = spec.tokenDefinition
    ?? (spec.tokenName === 'Treasure' ? builtTokenSpec('Treasure') : null)
  const rawToken = definition
    ? {
      ...catalogToken,
      name: spec.tokenName,
      type_line: definition.typeLine ?? catalogToken?.type_line,
      power: definition.power ?? catalogToken?.power,
      toughness: definition.toughness ?? catalogToken?.toughness,
      plusOneCounters: definition.plusOneCounters ?? catalogToken?.plusOneCounters,
      loyalty: definition.loyalty ?? catalogToken?.loyalty,
      ...(typeof definition.manaCost === 'string'
        ? { mana_cost: definition.manaCost }
        : catalogToken?.mana_cost !== undefined ? { mana_cost: catalogToken.mana_cost } : {}),
      ...(Number.isSafeInteger(definition.cmc)
        ? { cmc: definition.cmc }
        : Number.isSafeInteger(catalogToken?.cmc) ? { cmc: catalogToken.cmc } : {}),
      colors: definition.colors ?? catalogToken?.colors,
      keywords: definition.keywords ?? catalogToken?.keywords,
      keywordValues: definition.keywordValues ?? catalogToken?.keywordValues,
      ...(Number.isSafeInteger(definition.crewPowerBonus)
        ? { crewPowerBonus: definition.crewPowerBonus }
        : {}),
      ...(definition.delayedExileAtNextEndStep === true
        ? { exileAtNextEndStepTurnNumber: turnState.turnNumber }
        : {}),
      oracle_text: definition.oracleText ?? catalogToken?.oracle_text,
      scryfall_uri: catalogToken?.scryfall_uri ?? `manual:${spec.tokenName} token`,
    }
    : catalogToken ?? null
  const replacedToken = rawToken && seat && spec.skipTokenReplacements !== true
    ? applyFishersTalentTokenReplacement(seats, turnState, seat.id, rawToken, cardHasRule, hasLostAllAbilities)
    : rawToken
  const token = replacedToken && replacedToken !== rawToken
    ? {
      ...rawToken,
      name: replacedToken.name,
      type_line: replacedToken.typeLine ?? replacedToken.type_line,
      power: replacedToken.power,
      toughness: replacedToken.toughness,
      colors: replacedToken.colors,
      keywords: replacedToken.keywords ?? [],
      scryfall_uri: `manual:${replacedToken.name} token`,
    }
    : rawToken
  if (!seat || !Array.isArray(seat.battlefieldCards)) {
    return 'The spell controller cannot create tokens right now.'
  }
  if (!token || typeof token.scryfall_uri !== 'string') {
    return `This card has no matching ${spec.tokenName} token.`
  }
  const isCreatureToken = /\bCreature\b/i.test(token.type_line ?? '')
  seat = resolveGatherSpecimensSeat(seats, turnState, seat, isCreatureToken)
  seat = resolveCraftyCutpurseSeat(seats, turnState, seat)
  const bloodthirst = isCreatureToken
    ? bloodthirstCounterAmount(token, seat.id, seats, turnState)
    : { ok: true, amount: 0 }
  if (!bloodthirst.ok) return bloodthirst.error
  const resolved = resolveCount()
  const { baseCount } = resolved
  // "If an effect would create one or more tokens under your control, it
  // creates twice that many instead" (RE2), or replaces/adds tokens (A5C).
  const tokenReplacement = resolved.count > 0 && spec.skipTokenReplacements !== true
    ? applyReplacementEffects(seats, turnState, {
      type: 'token-creation', targetSeatId: seat.id, amount: resolved.count, tokenTypeLine: token.type_line ?? '',
    }, { excludeEffectIds: spec.excludeEffectIds }).event
    : null
  const count = tokenReplacement ? Math.min(999, tokenReplacement.amount ?? resolved.count) : resolved.count
  const effectiveToken = tokenReplacement?.token ? {
    name: tokenReplacement.token.name,
    type_line: tokenReplacement.token.typeLine,
    scryfall_uri: `token://replacement/${encodeURIComponent(tokenReplacement.token.name)}`,
    imageUrl: '/card-back.webp',
    power: tokenReplacement.token.power !== undefined ? String(tokenReplacement.token.power) : undefined,
    toughness: tokenReplacement.token.toughness !== undefined ? String(tokenReplacement.token.toughness) : undefined,
    colors: tokenReplacement.token.colors ?? [],
    keywords: tokenReplacement.token.keywords ?? [],
    oracle_text: tokenReplacement.token.oracleText ?? '',
  } : token
  const effectiveIsCreature = /\bCreature\b/i.test(effectiveToken.type_line ?? '')
  const bonusTokens = Array.isArray(tokenReplacement?.bonusTokens) ? tokenReplacement.bonusTokens : []
  if (baseCount < 0 || baseCount > 999) return 'The requested token count is invalid.'
  if (!Number.isSafeInteger(count) || count < 0 || count > 999) {
    return 'The requested token count is invalid.'
  }
  const isArtifactToken = /\bArtifact\b/i.test(effectiveToken.type_line ?? '')
  const worldwalkerMapCount = spec.skipWorldwalkerReplacement === true || !isArtifactToken
    ? 0
    : count * (seat.battlefieldCards ?? []).filter((permanent) =>
      cardHasRule(permanent, 'createsAdditionalMapWithArtifactTokens', seats, turnState) === true).length
  if (!Number.isSafeInteger(worldwalkerMapCount) || worldwalkerMapCount > 999) {
    return 'The requested Map token count is invalid.'
  }
  if (count > 0) {
    turnState.tokensCreatedThisTurnBySeatId ??= {}
    turnState.tokensCreatedThisTurnBySeatId[seat.id] = turnState.turnNumber
  }
  if (typeof spec.mirrormindCrownCardId === 'string'
    && ['do', 'decline'].includes(spec.choice)) {
    const crown = findBattlefieldCard(seats, spec.mirrormindCrownCardId)
    const creature = findBattlefieldCard(seats, spec.mirrormindCreatureCardId)
    if (crown && creature && crown.card.attachedToCardId === creature.card.id
      && crown.seat.id === seat.id) {
      crown.card.mirrormindReplacementTurnNumber = turnState.turnNumber
      if (spec.choice === 'do') {
        for (let index = 0; index < count; index += 1) {
          createCopyToken(seats, turnState, stackObject, creature.card.id,
            'any', false, 0, events)
        }
        return undefined
      }
    }
  }
  if (typeof spec.esixCopyCardId === 'string' && spec.esixCopyCardId.length > 0) {
    const chosen = findBattlefieldCard(seats, spec.esixCopyCardId)
    if (chosen) {
      const esixStack = { ...stackObject, controllerSeatId: seat.id }
      for (let index = 0; index < count; index += 1) {
        createCopyToken(seats, turnState, esixStack, chosen.card.id, 'any', false, 0, events)
      }
      return undefined
    }
  }
  for (let index = 0; index < count; index += 1) {
    const position = findAvailableBattlefieldPosition(seat)
    const createdToken = {
      id: randomUUID(),
      ownerSeatId: seat.id,
      name: effectiveToken.name,
      type_line: effectiveToken.type_line,
      scryfall_uri: effectiveToken.scryfall_uri,
      imageUrl: effectiveToken.imageUrl ?? '/card-back.webp',
      power: effectiveToken.power,
      toughness: effectiveToken.toughness,
      loyalty: effectiveToken.loyalty,
      ...(typeof effectiveToken.mana_cost === 'string' ? { mana_cost: effectiveToken.mana_cost } : {}),
      ...(Number.isSafeInteger(effectiveToken.cmc) ? { cmc: effectiveToken.cmc } : {}),
      ...(Number.isSafeInteger(effectiveToken.plusOneCounters) && effectiveToken.plusOneCounters > 0
        ? { plusOneCounters: effectiveToken.plusOneCounters, showPlusOneCounters: true }
        : {}),
      ...(Number.isSafeInteger(effectiveToken.crewPowerBonus)
        ? { crewPowerBonus: effectiveToken.crewPowerBonus }
        : {}),
      oracle_text: effectiveToken.oracle_text,
      ...(spec.grantHasteUntilEndOfTurn === true
        ? { sokenzanHasteUntilTurnEnd: true }
        : {}),
      ...(spec.dynamicPowerToughness
        ? { dynamicPowerToughness: spec.dynamicPowerToughness }
        : {}),
      keywords: effectiveToken.keywords ?? [],
      keywordValues: effectiveToken.keywordValues,
      colors: effectiveToken.colors ?? [],
      isToken: true,
      isRenowned: false,
      isMonstrous: false,
      rotation: spec.tapped === true
        || effectiveIsCreature && seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) =>
          cardHasRule(permanent, 'creaturesEnterTapped') === true))
        ? 90 : 0,
      ...(spec.sacrificeAtNextEndStep === true
        ? { sacrificeAtNextEndStepTurnNumber: turnState.turnNumber + (turnState.step === 'endStep' ? 1 : 0),
          sacrificeAtNextEndStepControllerSeatId: stackObject.controllerSeatId,
          ...(typeof stackObject.sourceCardId === 'string' ? { sacrificeAtNextEndStepSourceCardId: stackObject.sourceCardId } : {}) }
        : {}),
      ...(spec.destroyAtNextEndStep === true
        ? { destroyAtNextEndStepTurnNumber: turnState.turnNumber + (turnState.step === 'endStep' ? 1 : 0),
          destroyAtNextEndStepControllerSeatId: stackObject.controllerSeatId,
          destroyAtNextEndStepSourceCardId: stackObject.sourceCardId }
        : {}),
      x: position.x,
      y: position.y,
      enteredTurnNumber: turnState.turnNumber,
      ...(Number.isSafeInteger(effectiveToken.keywordValues?.Vanishing) && effectiveToken.keywordValues.Vanishing > 0
        ? { timeCounters: effectiveToken.keywordValues.Vanishing } : {}),
      battlefieldTimestamp: (() => {
        const ts = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
        turnState.nextEffectTimestamp = ts + 1
        return ts
      })(),
    }
    if (typeof stackObject?.sourceCardId === 'string') {
      const creator = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
      Object.defineProperty(createdToken, 'createdByCardId', { value: stackObject.sourceCardId, enumerable: false, writable: true, configurable: true })
      if (creator) Object.defineProperty(createdToken, 'createdByExits', { value: creator.battlefieldExits ?? 0, enumerable: false, writable: true, configurable: true })
    }
    applyEntryBloodthirst(createdToken, bloodthirst.amount, seat, events)
    const dragonstormEntryCounters = getDragonstormEntryCounterCount(
      seats,
      turnState,
      createdToken,
      seat.id,
    )
    if (dragonstormEntryCounters > 0) {
      createdToken.plusOneCounters = dragonstormEntryCounters
      createdToken.showPlusOneCounters = true
      events.push(counterAddedEvent({
        cardId: createdToken.id,
        seatId: seat.id,
        counterType: '+1/+1',
        amount: dragonstormEntryCounters,
      }, seat.id))
    }
    seat.battlefieldCards.push(createdToken)
    for (const keyword of spec.temporaryKeywords ?? []) {
      getRuntimeArray(turnState, 'continuousEffects').push({ id: randomUUID(),
        sourceCardId: stackObject.sourceCardId, targetCardId: createdToken.id,
        duration: 'untilEndOfTurn', layer: 'ability', operation: { type: 'addKeyword', keyword },
        timestamp: turnState.nextEffectTimestamp ?? 1 })
      turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
    }
    if (spec.linkExiledSourceToCreatedToken === true) {
      const exiledSource = seats.flatMap((owner) => owner.exileCards ?? [])
        .find((card) => card.id === stackObject.sourceCardId)
      if (exiledSource) {
        turnState.linkedExileReturnsByTokenId ??= {}
        turnState.linkedExileReturnsByTokenId[createdToken.id] = exiledSource.id
      }
    }
    if (spec.attachSourceToCreatedToken === true) {
      const equipment = findBattlefieldCard(seats, stackObject.sourceCardId)
      if (equipment && /\bEquipment\b/i.test(equipment.card.type_line ?? '')) {
        attachEquipmentToTarget(seats, equipment.card, createdToken, events, turnState, stackObject, spec)
      }
    }
    if (spec.attacking === true) {
      turnState.attackers ??= []
      const defenderSeatId = Array.isArray(spec.defendingSeatIds) && spec.defendingSeatIds.length > 0
        ? spec.defendingSeatIds[index % spec.defendingSeatIds.length]
        : spec.defendingSeatId
      turnState.attackers.push({
        cardId: createdToken.id,
        defenderSeatId,
      })
    }
    events.push({
      type: 'permanent-entered',
      cardId: createdToken.id,
      seatId: seat.id,
      cardName: createdToken.name,
      scryfallUri: createdToken.scryfall_uri,
    })
    events.push({
      type: 'token-created',
      seatId: seat.id,
      cardId: createdToken.id,
      cardName: createdToken.name,
      typeLine: createdToken.type_line,
      isToken: true,
    })
  }
  for (const bonus of bonusTokens) {
    if (!bonus?.token || !(bonus.amount > 0)) continue
    // B22 (616.1): each replacement applies once to the creation event, so a bonus token gets none of the bonus replacements that
    // already applied to it (two Xorns: two more Treasures, not four); other replacements (a doubler) still apply.
    const excludeEffectIds = [...(spec.excludeEffectIds ?? []), ...bonusTokens.map((entry) => entry?.sourceEffectId).filter(Boolean)]
    const error = createTokensForRules(seats, turnState, stackObject, {
      tokenName: bonus.token.name, count: bonus.amount,
      targetSeatId: seat.id,
      ...(bonus.preserveTapped === true && spec.tapped === true ? { tapped: true } : {}),
      excludeEffectIds,
      skipWorldwalkerReplacement: true,
      tokenDefinition: bonus.token,
    }, events, () => ({ baseCount: bonus.amount, count: bonus.amount }))
    if (error) return error
  }
  if (worldwalkerMapCount > 0) {
    const error = createTokensForRules(seats, turnState, stackObject, {
      tokenName: 'Map', count: worldwalkerMapCount,
      skipWorldwalkerReplacement: true,
      tokenDefinition: builtTokenSpec('Map'),
    }, events, () => ({ baseCount: worldwalkerMapCount, count: worldwalkerMapCount }))
    if (error) return error
  }
  return undefined
}

// RV44: the replacement effects of "if one or more tokens would be created" for tokens made outside createTokensForRules (token
// copies, Germs, Armies): returns how many are created now; the tokens the replacements add ("those tokens plus a Food token",
// 614.1a) are created here.
export function replaceTokenCreation(seats, turnState, stackObject, { seatId, amount, typeLine }, events) {
  if (!(amount > 0)) return amount
  const replaced = applyReplacementEffects(seats, turnState, { type: 'token-creation', targetSeatId: seatId, amount,
    tokenTypeLine: typeLine ?? '' }).event
  const bonusTokens = Array.isArray(replaced.bonusTokens) ? replaced.bonusTokens : []
  const excludeEffectIds = bonusTokens.map((entry) => entry?.sourceEffectId).filter(Boolean)
  for (const bonus of bonusTokens) {
    if (!bonus?.token || !(bonus.amount > 0)) continue
    createTokensForRules(seats, turnState, stackObject, { tokenName: bonus.token.name, count: bonus.amount, targetSeatId: seatId,
      excludeEffectIds, skipWorldwalkerReplacement: true, tokenDefinition: bonus.token },
    events, () => ({ baseCount: bonus.amount, count: bonus.amount }))
  }
  return Number.isSafeInteger(replaced.amount) ? Math.max(0, Math.min(100, replaced.amount)) : amount
}

// Worldwalker Helm: creating an artifact token also creates Map tokens, one
// per Helm. Used where artifact tokens are not created through
// createTokensForRules. Moved from rules-instructions.mjs.
export function createWorldwalkerMapsForRules(seats, turnState, stackObject, artifactTokenCount, events) {
  const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
  const helmCount = (controller?.battlefieldCards ?? []).filter((permanent) =>
    cardHasRule(permanent, 'createsAdditionalMapWithArtifactTokens', seats, turnState) === true).length
  const count = artifactTokenCount * helmCount
  if (!controller || count <= 0) return
  return createTokensForRules(seats, turnState, stackObject, {
    tokenName: 'Map', count, skipWorldwalkerReplacement: true,
    tokenDefinition: builtTokenSpec('Map'),
  }, events, () => ({ baseCount: count, count }))
}
