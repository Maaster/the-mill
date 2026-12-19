import { randomUUID } from 'node:crypto'
import { refreshBattlefieldRuleEffects } from '../card-rules.mjs'
import { ATTRACTION_METADATA_BY_NAME, CONTRAPTION_METADATA_BY_NAME } from '../engine/supplemental-card-metadata.mjs'
import { getRedactedFaceDownStackLabel, isFaceDownStackItem } from '../faces/face-down-identity.mjs'
import { deriveCardCharacteristics, withDerivationCache } from '../rules-characteristics.mjs'
import { getPendingInteractions } from '../rules-state/pending-interaction.mjs'
import { summarizeAppliedContinuousEffects } from '../table-view.mjs'
import { isCardFaceDown } from '../view/visibility-rules.mjs'

export { isCardFaceDown }

export const BOARDSTATE_EXPORT_FORMAT = 'the-mill-boardstate-export'
export const BOARDSTATE_EXPORT_SCHEMA_VERSION = 2

const SUPPLEMENTAL_BY_CATALOG_ID = new Map([
  ...Object.entries(ATTRACTION_METADATA_BY_NAME).map(([name, meta]) => [meta.catalogId, { name, ...meta }]),
  ...Object.entries(CONTRAPTION_METADATA_BY_NAME).map(([name, meta]) => [meta.catalogId, { name, ...meta }]),
])

function sanitizeForJson(value, seen = new WeakSet()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol') return undefined
  if (value instanceof Date) return value.toISOString()
  if (value instanceof Error) {
    return { name: value.name, message: value.message }
  }
  if (value instanceof Set) {
    return Array.from(value, (item) => sanitizeForJson(item, seen))
  }
  if (value instanceof Map) {
    const out = {}
    for (const [k, v] of value.entries()) {
      const sanitized = sanitizeForJson(v, seen)
      if (sanitized !== undefined) out[String(k)] = sanitized
    }
    return out
  }
  if (typeof value !== 'object') return undefined
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return value.map((item) => {
        const sanitized = sanitizeForJson(item, seen)
        return sanitized === undefined ? null : sanitized
      })
    }
    const out = {}
    for (const [key, entry] of Object.entries(value)) {
      const sanitized = sanitizeForJson(entry, seen)
      if (sanitized !== undefined) out[key] = sanitized
    }
    return out
  } finally {
    seen.delete(value)
  }
}

function resolveCatalogIdForCard(card, cardCatalog) {
  if (!card || typeof card !== 'object') return null
  if (typeof card.catalogId === 'string' && card.catalogId.length > 0) return card.catalogId
  if (typeof card.scryfallId === 'string' && card.scryfallId.length > 0) return card.scryfallId
  if (typeof card.name === 'string' && card.name.length > 0) {
    const attrMeta = ATTRACTION_METADATA_BY_NAME[card.name]
    if (attrMeta?.catalogId) return attrMeta.catalogId
    const contMeta = CONTRAPTION_METADATA_BY_NAME[card.name]
    if (contMeta?.catalogId) return contMeta.catalogId
    if (typeof cardCatalog?.findPlayableCardByName === 'function') {
      const found = cardCatalog.findPlayableCardByName(card.name)
      if (typeof found?.id === 'string' && found.id.length > 0) return found.id
    }
  }
  return null
}

const HIDDEN_CARD_STRIPPED_FIELDS = new Set([
  'name', 'oracle_text', 'oracleText', 'type_line', 'typeLine',
  'mana_cost', 'manaCost', 'cmc', 'power', 'toughness', 'loyalty', 'defense',
  'colors', 'color_identity', 'keywords', 'keywordValues', 'keywordCosts',
  'produced_mana', 'scryfall_uri', 'scryfallUri', 'imageUrl', 'image_url',
  'backImageUrl', 'back_image_url', 'backName', 'card_faces', 'all_parts', 'tokens',
  'landRulesDefinition', 'landRulesDefinitions', 'tags', 'layout',
  'rarity', 'set', 'collector_number', 'plottedTurnNumber',
  'conspiracyAgenda', 'secretChoice', 'namedCard', 'chosenCardName', 'printedName',
  'nameStickers',
])

// #404: Strip all human-readable card-identifying fields from hidden-zone cards,
// keeping only runtime instance UUID, SQLite catalogId UUID, and non-identifying runtime state.
function toObfuscatedHiddenCard(card, cardCatalog) {
  if (!card || typeof card !== 'object') return null
  const catalogId = resolveCatalogIdForCard(card, cardCatalog)
  const out = {
    id: card.id,
    catalogId,
    hidden: true,
  }
  for (const [key, value] of Object.entries(card)) {
    if (key === 'id' || key === 'catalogId' || key === 'scryfallId' || key === 'hidden') continue
    if (HIDDEN_CARD_STRIPPED_FIELDS.has(key)) continue
    if (key === 'stickers') {
      if (Array.isArray(value) && value.length > 0) {
        out.stickers = value.map((s) => ({
          id: s.id,
          sheetName: s.sheetName,
          kind: s.kind,
          cost: s.cost,
          timestamp: s.timestamp,
          ...(s.kind === 'name' && Number.isSafeInteger(s.position) ? { position: s.position } : {}),
          ...(s.kind === 'pt' && Number.isSafeInteger(s.power) && Number.isSafeInteger(s.toughness)
            ? { power: s.power, toughness: s.toughness }
            : {}),
          ...(s.kind === 'ability' && Number.isSafeInteger(s.abilityIndex) ? { abilityIndex: s.abilityIndex } : {}),
        }))
      }
      continue
    }
    out[key] = value
  }
  return sanitizeForJson(out)
}

function sanitizePublicCardForExport(card, cardCatalog) {
  if (!card || typeof card !== 'object') return card
  if (isCardFaceDown(card)) return toObfuscatedHiddenCard(card, cardCatalog)
  const copy = { ...card }
  if (copy.conspiracyAgenda && copy.conspiracyAgendaRevealed !== true) {
    delete copy.conspiracyAgenda
  }
  if (copy.secretChoice && copy.secretChoice.revealed !== true) {
    copy.secretChoice = { kind: copy.secretChoice.kind, revealed: false }
  }
  return sanitizeForJson(copy)
}

function sanitizePhasedGroupsForExport(groups, cardCatalog) {
  if (!Array.isArray(groups)) return []
  return groups.map((group) => {
    if (!group || typeof group !== 'object') return group
    return sanitizeForJson({
      ...group,
      cards: (group.cards ?? []).map((entry) => {
        if (entry && typeof entry === 'object' && entry.card && typeof entry.card === 'object') {
          return { ...entry, card: sanitizePublicCardForExport(entry.card, cardCatalog) }
        }
        return sanitizePublicCardForExport(entry, cardCatalog)
      }),
    })
  })
}

function collectHiddenCardIdentitySets(seats, turnState) {
  const hiddenIds = new Set()
  const hiddenNames = new Set()
  const addCard = (c) => {
    if (!c || typeof c !== 'object') return
    if (typeof c.id === 'string' && c.id) hiddenIds.add(c.id)
    if (typeof c.name === 'string' && c.name) hiddenNames.add(c.name)
  }
  for (const seat of seats ?? []) {
    for (const c of seat?.handCards ?? []) addCard(c)
    for (const c of seat?.mainDeck ?? []) addCard(c)
    for (const c of seat?.sideboardCards ?? []) addCard(c)
    for (const c of seat?.attractionPile ?? []) addCard(c)
    for (const c of seat?.contraptionPile ?? []) addCard(c)
    for (const c of seat?.planarDeck ?? []) addCard(c)
    for (const c of seat?.battlefieldCards ?? []) if (isCardFaceDown(c)) addCard(c)
    for (const c of seat?.exileCards ?? []) if (isCardFaceDown(c)) addCard(c)
  }
  for (const c of turnState?.planarDeck ?? []) addCard(c)
  for (const item of turnState?.stack ?? []) {
    if (isFaceDownStackItem(item) && item?.cardSnapshot) addCard(item.cardSnapshot)
  }
  return { hiddenIds, hiddenNames }
}

function scrubDecisionOption(opt, hiddenIds, hiddenNames, cardCatalog) {
  if (!opt || typeof opt !== 'object') return opt
  const copy = { ...opt }
  const isHiddenCardRef = (typeof copy.cardId === 'string' && hiddenIds.has(copy.cardId))
    || (typeof copy.id === 'string' && hiddenIds.has(copy.id))
    || (typeof copy.value === 'string' && hiddenIds.has(copy.value))
    || (typeof copy.name === 'string' && hiddenNames.has(copy.name))
    || (typeof copy.label === 'string' && hiddenNames.has(copy.label))
  if (isHiddenCardRef) {
    if ('name' in copy) copy.name = 'Hidden card'
    if ('label' in copy) copy.label = 'Hidden card'
    if ('oracleText' in copy) delete copy.oracleText
    if ('oracle_text' in copy) delete copy.oracle_text
    if ('typeLine' in copy) delete copy.typeLine
    if ('type_line' in copy) delete copy.type_line
  } else if (typeof copy.label === 'string' && hiddenNames.size > 0) {
    for (const hiddenName of hiddenNames) {
      if (hiddenName.length >= 3 && copy.label.includes(hiddenName)) {
        copy.label = copy.label.replaceAll(hiddenName, 'Hidden card')
      }
    }
  }
  if (copy.card && typeof copy.card === 'object') {
    copy.card = toObfuscatedHiddenCard(copy.card, cardCatalog)
  }
  if (copy.spellCard && typeof copy.spellCard === 'object') {
    copy.spellCard = toObfuscatedHiddenCard(copy.spellCard, cardCatalog)
  }
  return copy
}

function scrubPendingChoicePayload(payload, hiddenIds, hiddenNames, cardCatalog) {
  if (!payload || typeof payload !== 'object') return payload
  const copy = { ...payload }
  if (copy.seat && typeof copy.seat === 'object') {
    delete copy.seat
  }
  if (copy.payload && typeof copy.payload === 'object') {
    copy.payload = scrubPendingChoicePayload(copy.payload, hiddenIds, hiddenNames, cardCatalog)
  }
  if (copy.decision && typeof copy.decision === 'object') {
    copy.decision = scrubPendingChoicePayload(copy.decision, hiddenIds, hiddenNames, cardCatalog)
  }
  if (copy.pending && typeof copy.pending === 'object') {
    copy.pending = scrubPendingChoicePayload(copy.pending, hiddenIds, hiddenNames, cardCatalog)
  }
  if (copy.effectContinuation && typeof copy.effectContinuation === 'object') {
    copy.effectContinuation = scrubEffectContinuation(copy.effectContinuation, hiddenIds, hiddenNames, cardCatalog)
  }
  if (copy.continuation && typeof copy.continuation === 'object') {
    copy.continuation = scrubEffectContinuation(copy.continuation, hiddenIds, hiddenNames, cardCatalog)
  }
  if (copy.manaAbilityResume && typeof copy.manaAbilityResume === 'object') {
    const resumeCopy = { ...copy.manaAbilityResume }
    if (resumeCopy.savedOuter && typeof resumeCopy.savedOuter === 'object') {
      resumeCopy.savedOuter = scrubEffectContinuation(resumeCopy.savedOuter, hiddenIds, hiddenNames, cardCatalog)
    }
    if (typeof resumeCopy.cardName === 'string' && hiddenNames.has(resumeCopy.cardName)) {
      resumeCopy.cardName = 'Hidden card'
    }
    copy.manaAbilityResume = resumeCopy
  }
  if (copy.cardSnapshot && typeof copy.cardSnapshot === 'object'
    && (isCardFaceDown(copy.cardSnapshot)
      || (typeof copy.cardSnapshot.id === 'string' && hiddenIds.has(copy.cardSnapshot.id))
      || (typeof copy.cardSnapshot.name === 'string' && hiddenNames.has(copy.cardSnapshot.name)))) {
    copy.cardSnapshot = toObfuscatedHiddenCard(copy.cardSnapshot, cardCatalog)
  }
  for (const arrayKey of ['cards', 'revealedCards', 'exiledCards', 'lookedCards', 'candidates']) {
    if (Array.isArray(copy[arrayKey])) {
      copy[arrayKey] = copy[arrayKey].map((item) => (
        item && typeof item === 'object' ? toObfuscatedHiddenCard(item, cardCatalog) : item
      ))
    }
  }
  if (copy.card && typeof copy.card === 'object') {
    copy.card = toObfuscatedHiddenCard(copy.card, cardCatalog)
  }
  if (Array.isArray(copy.options)) {
    copy.options = copy.options.map((opt) => scrubDecisionOption(opt, hiddenIds, hiddenNames, cardCatalog))
  }
  if (typeof copy.cardName === 'string' && hiddenNames.has(copy.cardName)) {
    copy.cardName = 'Hidden card'
  }
  return sanitizeForJson(copy)
}

function sanitizeSeatForExport(seat, cardCatalog, hiddenIdentity = null) {
  const { ownerSocketId, resumeToken, sideboard: _legacySideboardNames, ...rest } = seat ?? {}
  const hiddenIds = hiddenIdentity?.hiddenIds ?? new Set()
  const hiddenNames = hiddenIdentity?.hiddenNames ?? new Set()
  const scrubbed = {
    ...rest,
    occupied: Boolean(resumeToken || ownerSocketId),
    connected: Boolean(ownerSocketId),
    handCards: (seat?.handCards ?? []).map((c) => toObfuscatedHiddenCard(c, cardCatalog)).filter(Boolean),
    mainDeck: (seat?.mainDeck ?? []).map((c) => toObfuscatedHiddenCard(c, cardCatalog)).filter(Boolean),
    sideboardCards: (seat?.sideboardCards ?? []).map((c) => toObfuscatedHiddenCard(c, cardCatalog)).filter(Boolean),
    attractionPile: (seat?.attractionPile ?? []).map((c) => toObfuscatedHiddenCard(c, cardCatalog)).filter(Boolean),
    contraptionPile: (seat?.contraptionPile ?? []).map((c) => toObfuscatedHiddenCard(c, cardCatalog)).filter(Boolean),
    ...(Array.isArray(seat?.planarDeck)
      ? { planarDeck: seat.planarDeck.map((c) => toObfuscatedHiddenCard(c, cardCatalog)).filter(Boolean) }
      : {}),
    battlefieldCards: (seat?.battlefieldCards ?? []).map((c) => sanitizePublicCardForExport(c, cardCatalog)).filter(Boolean),
    exileCards: (seat?.exileCards ?? []).map((c) => sanitizePublicCardForExport(c, cardCatalog)).filter(Boolean),
    phasedOutPermanentGroups: sanitizePhasedGroupsForExport(seat?.phasedOutPermanentGroups, cardCatalog),
    commanderCard: seat?.commanderCard ? sanitizePublicCardForExport(seat.commanderCard, cardCatalog) : null,
    partnerCommanderCard: seat?.partnerCommanderCard ? sanitizePublicCardForExport(seat.partnerCommanderCard, cardCatalog) : null,
    companionCard: seat?.companionCard ? sanitizePublicCardForExport(seat.companionCard, cardCatalog) : null,
    ...(seat?.pendingInspection ? { pendingInspection: scrubPendingChoicePayload(seat.pendingInspection, hiddenIds, hiddenNames, cardCatalog) } : {}),
    ...(seat?.pendingDiscover ? { pendingDiscover: scrubPendingChoicePayload(seat.pendingDiscover, hiddenIds, hiddenNames, cardCatalog) } : {}),
    ...(seat?.pendingCascade ? { pendingCascade: scrubPendingChoicePayload(seat.pendingCascade, hiddenIds, hiddenNames, cardCatalog) } : {}),
    ...(seat?.pendingMadness ? { pendingMadness: scrubPendingChoicePayload(seat.pendingMadness, hiddenIds, hiddenNames, cardCatalog) } : {}),
    ...(seat?.pendingLandcycling ? { pendingLandcycling: scrubPendingChoicePayload(seat.pendingLandcycling, hiddenIds, hiddenNames, cardCatalog) } : {}),
    ...(seat?.pendingRulesChoice ? { pendingRulesChoice: scrubPendingChoicePayload(seat.pendingRulesChoice, hiddenIds, hiddenNames, cardCatalog) } : {}),
  }
  return sanitizeForJson(scrubbed)
}

function isCardLikeObject(value) {
  return Boolean(
    value && typeof value === 'object' && !Array.isArray(value)
    && typeof value.id === 'string'
    && (typeof value.name === 'string' || typeof value.type_line === 'string' || typeof value.oracle_text === 'string'),
  )
}

function scrubEffectContinuation(continuation, hiddenIds, hiddenNames, cardCatalog) {
  if (!continuation || typeof continuation !== 'object') return continuation
  const copy = { ...continuation }
  const redactSecretEntry = (entry) => ({ id: entry.id ?? null, secret: true, redacted: true })
  if (copy.decision && typeof copy.decision === 'object') {
    copy.decision = scrubPendingChoicePayload(copy.decision, hiddenIds, hiddenNames, cardCatalog)
  }
  if (copy.pending && typeof copy.pending === 'object') {
    copy.pending = scrubPendingChoicePayload(copy.pending, hiddenIds, hiddenNames, cardCatalog)
  }
  if (copy.pendingKeywordChoice && typeof copy.pendingKeywordChoice === 'object') {
    if (copy.pendingKeywordChoice.secret === true
      || copy.pendingKeywordChoice.isSecret === true
      || copy.pendingKeywordChoice.decision?.secret === true) {
      copy.pendingKeywordChoice = redactSecretEntry(copy.pendingKeywordChoice)
    } else {
      copy.pendingKeywordChoice = scrubPendingChoicePayload(copy.pendingKeywordChoice, hiddenIds, hiddenNames, cardCatalog)
    }
  }
  if (copy.pendingProcedure && typeof copy.pendingProcedure === 'object') {
    if (copy.pendingProcedure.secret === true
      || copy.pendingProcedure.isSecret === true
      || copy.pendingProcedure.decision?.secret === true
      || copy.pendingProcedure.continuation?.pending?.secret === true) {
      copy.pendingProcedure = redactSecretEntry(copy.pendingProcedure)
    } else {
      copy.pendingProcedure = scrubPendingChoicePayload(copy.pendingProcedure, hiddenIds, hiddenNames, cardCatalog)
    }
  }
  if (copy.bindings && typeof copy.bindings === 'object') {
    const scrubbedBindings = {}
    for (const [key, value] of Object.entries(copy.bindings)) {
      if (Array.isArray(value)) {
        scrubbedBindings[key] = value.map((entry) => {
          if (isCardLikeObject(entry)) return toObfuscatedHiddenCard(entry, cardCatalog)
          if (typeof entry === 'string' && hiddenNames.has(entry)) return 'Hidden card'
          return entry
        })
      } else if (isCardLikeObject(value)) {
        scrubbedBindings[key] = toObfuscatedHiddenCard(value, cardCatalog)
      } else if (typeof value === 'string' && hiddenNames.has(value)) {
        scrubbedBindings[key] = 'Hidden card'
      } else {
        scrubbedBindings[key] = value
      }
    }
    copy.bindings = scrubbedBindings
  }
  return copy
}

function sanitizeTurnStateForExport(turnState, cardCatalog, hiddenIdentity = null) {
  if (!turnState || typeof turnState !== 'object') return sanitizeForJson(turnState)
  const hiddenIds = hiddenIdentity?.hiddenIds ?? new Set()
  const hiddenNames = hiddenIdentity?.hiddenNames ?? new Set()
  const copy = { ...turnState }
  if (Array.isArray(copy.planarDeck)) {
    copy.planarDeck = copy.planarDeck.map((c) => toObfuscatedHiddenCard(c, cardCatalog)).filter(Boolean)
  }
  if (Array.isArray(copy.stack)) {
    copy.stack = copy.stack.map((item) => {
      if (!item || typeof item !== 'object') return item
      let nextItem = item
      if (isFaceDownStackItem(nextItem)) {
        nextItem = {
          ...nextItem,
          label: getRedactedFaceDownStackLabel(nextItem),
          ...(nextItem.cardSnapshot && typeof nextItem.cardSnapshot === 'object'
            ? { cardSnapshot: toObfuscatedHiddenCard(nextItem.cardSnapshot, cardCatalog) }
            : {}),
        }
      }
      if (nextItem.effectContinuation && typeof nextItem.effectContinuation === 'object') {
        nextItem = {
          ...nextItem,
          effectContinuation: scrubEffectContinuation(nextItem.effectContinuation, hiddenIds, hiddenNames, cardCatalog),
        }
      }
      if (Array.isArray(nextItem.instructions) && nextItem.instructions.some((ins) => ins?.effectContinuation)) {
        nextItem = {
          ...nextItem,
          instructions: nextItem.instructions.map((ins) => {
            if (!ins || typeof ins !== 'object' || !ins.effectContinuation) return ins
            return {
              ...ins,
              effectContinuation: scrubEffectContinuation(ins.effectContinuation, hiddenIds, hiddenNames, cardCatalog),
            }
          }),
        }
      }
      return nextItem
    })
  }
  if (Array.isArray(copy.subgameStack)) {
    copy.subgameStack = copy.subgameStack.map((frame) => {
      if (!frame || typeof frame !== 'object') return frame
      const parentHiddenIdentity = collectHiddenCardIdentitySets(frame.parentSeats ?? [], frame.parentTurnState ?? {})
      const scrubbedFrame = {
        ...frame,
        parentSeats: Array.isArray(frame.parentSeats)
          ? frame.parentSeats.map((s) => sanitizeSeatForExport(s, cardCatalog, parentHiddenIdentity))
          : [],
        parentTurnState: frame.parentTurnState
          ? sanitizeTurnStateForExport(frame.parentTurnState, cardCatalog, parentHiddenIdentity)
          : frame.parentTurnState,
      }
      if (frame.subgameEnteredCardsByOwnerId && typeof frame.subgameEnteredCardsByOwnerId === 'object') {
        scrubbedFrame.subgameEnteredCardsByOwnerId = Object.fromEntries(
          Object.entries(frame.subgameEnteredCardsByOwnerId).map(([seatId, cards]) => [
            seatId,
            Array.isArray(cards) ? cards.map((c) => toObfuscatedHiddenCard(c, cardCatalog)).filter(Boolean) : [],
          ]),
        )
      }
      return scrubbedFrame
    })
  }
  // Scrub pendingKeywordChoice and pendingProcedure (including unrevealed secret choices and hidden card refs)
  const redactSecretEntry = (entry) => ({ id: entry.id ?? null, secret: true, redacted: true })
  if (copy.pendingKeywordChoice && typeof copy.pendingKeywordChoice === 'object') {
    if (copy.pendingKeywordChoice.secret === true
      || copy.pendingKeywordChoice.isSecret === true
      || copy.pendingKeywordChoice.decision?.secret === true) {
      copy.pendingKeywordChoice = redactSecretEntry(copy.pendingKeywordChoice)
    } else {
      copy.pendingKeywordChoice = scrubPendingChoicePayload(copy.pendingKeywordChoice, hiddenIds, hiddenNames, cardCatalog)
    }
  }
  if (copy.pendingProcedure && typeof copy.pendingProcedure === 'object') {
    if (copy.pendingProcedure.secret === true
      || copy.pendingProcedure.isSecret === true
      || copy.pendingProcedure.decision?.secret === true
      || copy.pendingProcedure.continuation?.pending?.secret === true) {
      copy.pendingProcedure = redactSecretEntry(copy.pendingProcedure)
    } else {
      copy.pendingProcedure = scrubPendingChoicePayload(copy.pendingProcedure, hiddenIds, hiddenNames, cardCatalog)
    }
  }
  return sanitizeForJson(copy)
}

function toCompactCardSpec(card, cardCatalog, forceHidden = false) {
  if (!card || typeof card !== 'object') return null
  if (forceHidden || isCardFaceDown(card)) {
    return toObfuscatedHiddenCard(card, cardCatalog)
  }
  const spec = {
    id: card.id,
    catalogId: resolveCatalogIdForCard(card, cardCatalog),
    name: card.name,
  }
  if (card.ownerSeatId !== undefined) spec.ownerSeatId = card.ownerSeatId
  if (typeof card.rotation === 'number' && card.rotation !== 0) spec.rotation = card.rotation
  if (typeof card.x === 'number') spec.x = card.x
  if (typeof card.y === 'number') spec.y = card.y
  if (card.isToken) spec.isToken = true
  if (card.isCommander) spec.isCommander = true
  if (card.faceIndex !== undefined && card.faceIndex !== 0) spec.faceIndex = card.faceIndex
  if (card.plusOneCounters) spec.plusOneCounters = card.plusOneCounters
  if (card.minusOneCounters) spec.minusOneCounters = card.minusOneCounters
  if (card.counters && typeof card.counters === 'object' && Object.keys(card.counters).length > 0) {
    spec.counters = sanitizeForJson(card.counters)
  }
  if (Array.isArray(card.stickers) && card.stickers.length > 0) spec.stickers = sanitizeForJson(card.stickers)
  if (Array.isArray(card.nameStickers) && card.nameStickers.length > 0) spec.nameStickers = sanitizeForJson(card.nameStickers)
  if (Array.isArray(card.attractionLights) && card.attractionLights.length > 0) spec.attractionLights = [...card.attractionLights]
  if (Number.isSafeInteger(card.sprocket)) spec.sprocket = card.sprocket
  if (card.damageMarked) spec.damageMarked = card.damageMarked
  if (card.attachedToCardId) spec.attachedToCardId = card.attachedToCardId
  if (card.pairedCardId) spec.pairedCardId = card.pairedCardId
  if (card.chosenCreatureType) spec.chosenCreatureType = card.chosenCreatureType
  if (card.chosenColor) spec.chosenColor = card.chosenColor
  if (card.namedCard) spec.namedCard = card.namedCard
  if (card.enteredTurnNumber !== undefined) spec.enteredTurnNumber = card.enteredTurnNumber
  if (card.summoningSick !== undefined) spec.summoningSick = card.summoningSick
  if (card.type_line && card.isToken) spec.type_line = card.type_line
  if (card.power !== undefined && card.isToken) spec.power = card.power
  if (card.toughness !== undefined && card.isToken) spec.toughness = card.toughness
  if (Array.isArray(card.keywords) && card.keywords.length > 0 && card.isToken) spec.keywords = [...card.keywords]
  if (Array.isArray(card.colors) && card.colors.length > 0 && card.isToken) spec.colors = [...card.colors]
  return spec
}

function buildReplayableSeedState(seats, turnState, gameLog, cardCatalog, hiddenIdentity = null) {
  return sanitizeForJson({
    reset: true,
    preserveClaims: false,
    seats: (seats ?? []).map((seat) => ({
      id: seat.id,
      occupied: Boolean(seat.resumeToken || seat.ownerSocketId),
      playerName: seat.playerName ?? null,
      playerId: seat.playerId ?? null,
      autoPassEnabled: seat.autoPassEnabled === true,
      lifeTotal: seat.lifeTotal,
      poisonCounters: seat.poisonCounters ?? 0,
      energyCounters: seat.energyCounters ?? 0,
      ticketCounters: seat.ticketCounters ?? 0,
      ...(Array.isArray(seat.stickerSheets) && seat.stickerSheets.length > 0 ? { stickerSheets: [...seat.stickerSheets] } : {}),
      speed: seat.speed ?? 0,
      isEliminated: seat.isEliminated === true,
      hasCityBlessing: seat.hasCityBlessing === true,
      openingHandLockedIn: seat.openingHandLockedIn === true,
      commanderCount: seat.commanderCount ?? 0,
      commanderCastCounts: seat.commanderCastCounts ?? {},
      partnerCount: seat.partnerCount ?? 0,
      manaCounters: seat.manaCounters ?? { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      commanderDamage: seat.commanderDamage ?? {},
      commanderCard: seat.commanderCard ? toCompactCardSpec(seat.commanderCard, cardCatalog) : null,
      partnerCommanderCard: seat.partnerCommanderCard ? toCompactCardSpec(seat.partnerCommanderCard, cardCatalog) : null,
      companionCard: seat.companionCard ? toCompactCardSpec(seat.companionCard, cardCatalog) : null,
      mainDeck: (seat.mainDeck ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      handCards: (seat.handCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      battlefieldCards: (seat.battlefieldCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      graveyardCards: (seat.graveyardCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      exileCards: (seat.exileCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      sideboardCards: (seat.sideboardCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      attractionPile: (seat.attractionPile ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      junkyardCards: (seat.junkyardCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      ...(seat.lastAttractionRoll ? { lastAttractionRoll: seat.lastAttractionRoll } : {}),
      contraptionPile: (seat.contraptionPile ?? []).map((c) => toCompactCardSpec(c, cardCatalog, true)).filter(Boolean),
      scrapyardCards: (seat.scrapyardCards ?? []).map((c) => toCompactCardSpec(c, cardCatalog)).filter(Boolean),
      ...(Number.isSafeInteger(seat.crankSprocket) ? { crankSprocket: seat.crankSprocket } : {}),
      phasedOutPermanentGroups: sanitizePhasedGroupsForExport(seat.phasedOutPermanentGroups, cardCatalog),
    })),
    turnState: sanitizeTurnStateForExport(turnState, cardCatalog, hiddenIdentity),
    gameLog: Array.isArray(gameLog) ? gameLog : [],
  })
}

function buildDerivedDiagnostics(seats, turnState, hiddenIdentity = null, cardCatalog = null) {
  const battlefield = []
  let pendingInteractions = []
  const hiddenIds = hiddenIdentity?.hiddenIds ?? new Set()
  const hiddenNames = hiddenIdentity?.hiddenNames ?? new Set()

  try {
    const rawPending = sanitizeForJson(
      getPendingInteractions(turnState, seats, { includePregame: true }),
    )
    pendingInteractions = Array.isArray(rawPending)
      ? rawPending.map((item) => scrubPendingChoicePayload(item, hiddenIds, hiddenNames, cardCatalog))
      : rawPending
  } catch (error) {
    pendingInteractions = [{ error: error instanceof Error ? error.message : String(error) }]
  }

  withDerivationCache(seats, turnState, () => {
    for (const seat of seats ?? []) {
      for (const card of seat.battlefieldCards ?? []) {
        const faceDown = isCardFaceDown(card)
        const isRulesFaceDown = card.isMorphedFaceDown === true
          || card.isDisguisedFaceDown === true
          || card.isCloakedFaceDown === true
          || card.isManifestedFaceDown === true
          || card.isIllusionaryMaskFaceDown === true
          || card.isArtifactCreature55FaceDown === true
        const isManualFaceDown = faceDown && !isRulesFaceDown
        const appliedEffects = []
        let derived = null
        let derivationError = null
        if (turnState?.rulesEnabled !== false && !isManualFaceDown) {
          try {
            derived = deriveCardCharacteristics(
              card,
              turnState?.continuousEffects ?? [],
              seats,
              turnState,
              { collectAppliedEffects: appliedEffects },
            )
          } catch (error) {
            derivationError = error instanceof Error ? error.message : String(error)
          }
        }
        const effectsSummary = appliedEffects.length > 0
          ? summarizeAppliedContinuousEffects(appliedEffects, seats)
          : []
        battlefield.push(sanitizeForJson({
          cardId: card.id,
          seatId: seat.id,
          name: faceDown ? 'Face-down permanent' : (derived?.name ?? card.name),
          printedName: faceDown ? 'Face-down permanent' : card.name,
          tapped: (card.rotation ?? 0) !== 0,
          ...(faceDown ? { faceDown: true } : {}),
          typeLine: isManualFaceDown ? 'Creature' : (derived?.typeLine ?? (faceDown ? 'Creature' : (card.type_line ?? ''))),
          ...(!isManualFaceDown && derived?.power !== undefined && derived?.power !== null ? { power: derived.power } : {}),
          ...(!isManualFaceDown && derived?.toughness !== undefined && derived?.toughness !== null ? { toughness: derived.toughness } : {}),
          keywords: isManualFaceDown ? [] : (derived?.keywords ?? (faceDown ? [] : (card.keywords ?? []))),
          colors: isManualFaceDown ? [] : (derived?.colors ?? (faceDown ? [] : (card.colors ?? []))),
          ...(derived?.abilitiesRemoved ? { abilitiesRemoved: true } : {}),
          ...(card.damageMarked > 0 ? { damageMarked: card.damageMarked } : {}),
          ...(card.attachedToCardId ? { attachedToCardId: card.attachedToCardId } : {}),
          ...(effectsSummary.length > 0 ? { appliedEffects: effectsSummary } : {}),
          ...(derivationError ? { derivationError } : {}),
        }))
      }
    }
  })

  return {
    battlefield,
    pendingInteractions,
  }
}

function buildSummary(seats, turnState, derived) {
  const stack = Array.isArray(turnState?.stack) ? turnState.stack : []
  return sanitizeForJson({
    turnNumber: turnState?.turnNumber ?? 0,
    step: turnState?.step ?? null,
    activeSeatId: turnState?.activeSeatId ?? null,
    prioritySeatId: turnState?.prioritySeatId ?? null,
    rulesEnabled: turnState?.rulesEnabled === true,
    gameStarted: turnState?.gameStarted === true,
    mulliganWindowOpen: turnState?.mulliganWindowOpen === true,
    gameOver: turnState?.gameOver === true,
    winnerSeatId: turnState?.winnerSeatId ?? null,
    stackCount: stack.length,
    stackItems: stack.map((item) => ({
      id: item?.id ?? null,
      kind: item?.kind ?? null,
      label: isFaceDownStackItem(item)
        ? getRedactedFaceDownStackLabel(item)
        : (item?.label ?? item?.cardSnapshot?.name ?? null),
      controllerSeatId: item?.controllerSeatId ?? null,
      sourceCardId: item?.sourceCardId ?? null,
    })),
    pendingInteractionCount: Array.isArray(derived.pendingInteractions) ? derived.pendingInteractions.length : 0,
    seats: (seats ?? []).map((seat) => ({
      id: seat.id,
      playerName: seat.playerName ?? null,
      occupied: Boolean(seat.resumeToken || seat.ownerSocketId),
      connected: Boolean(seat.ownerSocketId),
      isAi: seat.isAi === true,
      isEliminated: seat.isEliminated === true,
      lifeTotal: seat.lifeTotal,
      poisonCounters: seat.poisonCounters ?? 0,
      energyCounters: seat.energyCounters ?? 0,
      counts: {
        library: seat.mainDeck?.length ?? 0,
        hand: seat.handCards?.length ?? 0,
        battlefield: seat.battlefieldCards?.length ?? 0,
        graveyard: seat.graveyardCards?.length ?? 0,
        exile: seat.exileCards?.length ?? 0,
        sideboard: seat.sideboardCards?.length ?? 0,
      },
      hasPendingChoice: Boolean(
        seat.pendingRulesChoice
        || seat.pendingDiscover
        || seat.pendingCascade
        || seat.pendingMadness
        || seat.pendingLandcycling
        || seat.pendingInspection,
      ),
    })),
  })
}

export function buildBoardstateExportFilename(exportData) {
  const turnNumber = Number.isSafeInteger(exportData?.summary?.turnNumber)
    ? exportData.summary.turnNumber
    : 0
  const iso = typeof exportData?.exportedAt === 'string'
    ? exportData.exportedAt
    : new Date().toISOString()
  const compactTimestamp = iso.replace(/[:.]/g, '-').replace(/Z$/, 'Z')
  return `mtg-boardstate-t${turnNumber}-${compactTimestamp}.json`
}

export function buildBoardstateExport(ctx, options = {}) {
  const seats = ctx.seats ?? []
  const turnState = typeof ctx.getTurnState === 'function' ? ctx.getTurnState() : (ctx.turnState ?? {})
  const gameLog = Array.isArray(ctx.log?.gameLog) ? ctx.log.gameLog : []
  const cardCatalog = ctx.cardCatalog ?? null
  const frontendVersion = typeof options.frontendVersion === 'string' && options.frontendVersion.trim().length > 0
    ? options.frontendVersion.trim().slice(0, 40)
    : undefined
  const exportedAt = new Date().toISOString()

  const hiddenIdentity = collectHiddenCardIdentitySets(seats, turnState)
  const derived = buildDerivedDiagnostics(seats, turnState, hiddenIdentity, cardCatalog)
  const summary = buildSummary(seats, turnState, derived)
  const sanitizedSeats = seats.map((seat) => sanitizeSeatForExport(seat, cardCatalog, hiddenIdentity))
  const sanitizedTurnState = sanitizeTurnStateForExport(turnState, cardCatalog, hiddenIdentity)
  const sanitizedGameLog = sanitizeForJson(gameLog)
  const seedStatePayload = buildReplayableSeedState(seats, turnState, gameLog, cardCatalog, hiddenIdentity)

  return {
    format: BOARDSTATE_EXPORT_FORMAT,
    schemaVersion: BOARDSTATE_EXPORT_SCHEMA_VERSION,
    exportedAt,
    versions: {
      backend: ctx.backendVersion ?? 'unknown',
      ...(frontendVersion ? { frontend: frontendVersion } : {}),
    },
    summary,
    derived,
    turnState: sanitizedTurnState,
    seats: sanitizedSeats,
    gameLog: sanitizedGameLog,
    seedStatePayload,
  }
}

function rehydrateHiddenCard(ctx, card) {
  if (!card || typeof card !== 'object') return card
  const needsHydration = card.hidden === true || (!card.name && typeof card.catalogId === 'string')
  if (!needsHydration) return card
  const catalogId = typeof card.catalogId === 'string' ? card.catalogId : null
  const catalogCard = catalogId && typeof ctx.cardCatalog?.findCardById === 'function'
    ? ctx.cardCatalog.findCardById(catalogId)
    : null
  const supplemental = catalogId ? SUPPLEMENTAL_BY_CATALOG_ID.get(catalogId) : null
  const source = catalogCard ?? supplemental
  const { hidden: _stripHidden, ...runtimeFields } = card
  if (!source) return runtimeFields
  return {
    name: source.name,
    type_line: source.type_line ?? '',
    mana_cost: source.mana_cost ?? '',
    cmc: source.cmc ?? 0,
    oracle_text: source.oracle_text ?? '',
    keywords: Array.isArray(source.keywords) ? [...source.keywords] : [],
    ...(source.keywordValues ? { keywordValues: structuredClone(source.keywordValues) } : {}),
    ...(source.keywordCosts ? { keywordCosts: structuredClone(source.keywordCosts) } : {}),
    colors: Array.isArray(source.colors) ? [...source.colors] : [],
    ...(Array.isArray(source.color_identity) ? { color_identity: [...source.color_identity] } : {}),
    ...(source.power !== undefined ? { power: source.power } : {}),
    ...(source.toughness !== undefined ? { toughness: source.toughness } : {}),
    ...(source.loyalty !== undefined ? { loyalty: source.loyalty } : {}),
    ...(source.defense !== undefined ? { defense: source.defense } : {}),
    ...(Array.isArray(source.produced_mana) ? { produced_mana: [...source.produced_mana] } : {}),
    ...(Array.isArray(source.card_faces) ? { card_faces: structuredClone(source.card_faces) } : {}),
    ...(Array.isArray(source.all_parts) ? { all_parts: structuredClone(source.all_parts) } : {}),
    ...(Array.isArray(source.tokens) ? { tokens: structuredClone(source.tokens) } : {}),
    scryfall_uri: source.scryfall_uri ?? '',
    imageUrl: source.imageUrl ?? source.image_url ?? '',
    ...(source.backImageUrl ?? source.back_image_url ? { backImageUrl: source.backImageUrl ?? source.back_image_url } : {}),
    ...runtimeFields,
    catalogId: catalogId ?? source.id ?? null,
  }
}

function rehydrateSeatHiddenCards(ctx, seat) {
  if (!seat || typeof seat !== 'object') return seat
  const arrayZones = [
    'mainDeck', 'handCards', 'sideboardCards', 'battlefieldCards', 'graveyardCards',
    'exileCards', 'attractionPile', 'junkyardCards', 'contraptionPile', 'scrapyardCards', 'planarDeck',
  ]
  for (const zone of arrayZones) {
    if (Array.isArray(seat[zone])) {
      seat[zone] = seat[zone].map((card) => rehydrateHiddenCard(ctx, card))
    }
  }
  for (const single of ['commanderCard', 'partnerCommanderCard', 'companionCard']) {
    if (seat[single] && typeof seat[single] === 'object') {
      seat[single] = rehydrateHiddenCard(ctx, seat[single])
    }
  }
  if (Array.isArray(seat.phasedOutPermanentGroups)) {
    for (const group of seat.phasedOutPermanentGroups) {
      if (!Array.isArray(group?.cards)) continue
      group.cards = group.cards.map((entry) => {
        if (entry && typeof entry === 'object' && entry.card) {
          return { ...entry, card: rehydrateHiddenCard(ctx, entry.card) }
        }
        return rehydrateHiddenCard(ctx, entry)
      })
    }
  }
  return seat
}

function rehydrateTurnStateHiddenCards(ctx, turnState) {
  if (!turnState || typeof turnState !== 'object') return turnState
  if (Array.isArray(turnState.planarDeck)) {
    turnState.planarDeck = turnState.planarDeck.map((card) => rehydrateHiddenCard(ctx, card))
  }
  if (Array.isArray(turnState.subgameStack)) {
    for (const frame of turnState.subgameStack) {
      if (!frame || typeof frame !== 'object') continue
      if (Array.isArray(frame.parentSeats)) {
        for (const parentSeat of frame.parentSeats) {
          rehydrateSeatHiddenCards(ctx, parentSeat)
          hydrateSeatCards(ctx, parentSeat)
        }
      }
      if (frame.parentTurnState) {
        rehydrateTurnStateHiddenCards(ctx, frame.parentTurnState)
      }
      if (frame.subgameEnteredCardsByOwnerId && typeof frame.subgameEnteredCardsByOwnerId === 'object') {
        for (const [seatId, cards] of Object.entries(frame.subgameEnteredCardsByOwnerId)) {
          if (Array.isArray(cards)) {
            frame.subgameEnteredCardsByOwnerId[seatId] = cards.map((card) => rehydrateHiddenCard(ctx, card))
          }
        }
      }
    }
  }
  return turnState
}

function hydrateSeatCards(ctx, seat) {
  if (typeof ctx.hydrateLandRules !== 'function') return
  const cardGroups = [
    seat.mainDeck,
    seat.sideboard,
    seat.sideboardCards,
    seat.handCards,
    seat.graveyardCards,
    seat.exileCards,
    seat.battlefieldCards,
    seat.attractionPile,
    seat.junkyardCards,
    seat.contraptionPile,
    seat.scrapyardCards,
    [seat.commanderCard, seat.partnerCommanderCard, seat.companionCard],
    ...(seat.phasedOutPermanentGroups ?? []).map((group) => (group?.cards ?? []).map((entry) => entry?.card ?? entry)),
  ]
  for (const group of cardGroups) {
    if (!Array.isArray(group)) continue
    for (const card of group) {
      if (card && typeof card === 'object') ctx.hydrateLandRules(card)
    }
  }
}

export function importBoardstateIntoContext(ctx, rawSnapshot, options = {}) {
  const snapshot = rawSnapshot && typeof rawSnapshot === 'object' && rawSnapshot.snapshot && typeof rawSnapshot.snapshot === 'object'
    ? rawSnapshot.snapshot
    : rawSnapshot
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.seats)) {
    throw new Error('Boardstate snapshot must be an object containing a seats array.')
  }

  const preserveClaims = options.preserveClaims === true
  ctx.resetTableState({
    preserveClaims,
    removeAiSeats: false,
    clearZoneViewers: false,
  })

  for (const seat of ctx.seats) {
    const incoming = snapshot.seats.find((item) => item && typeof item === 'object' && item.id === seat.id)
    if (!incoming) continue

    const preservedOwnerSocketId = preserveClaims ? seat.ownerSocketId : null
    const preservedResumeToken = preserveClaims ? seat.resumeToken : null

    // Never trust session secrets from an imported JSON payload.
    const {
      ownerSocketId: _ignoredSocketId,
      resumeToken: _ignoredResumeToken,
      occupied,
      connected: _ignoredConnected,
      ...rest
    } = structuredClone(incoming)

    Object.assign(seat, rest, { id: seat.id })

    if (preserveClaims && (preservedOwnerSocketId || preservedResumeToken)) {
      seat.ownerSocketId = preservedOwnerSocketId
      seat.resumeToken = preservedResumeToken
    } else {
      seat.ownerSocketId = null
      seat.resumeToken = occupied === true ? randomUUID() : null
    }

    rehydrateSeatHiddenCards(ctx, seat)

    if (Array.isArray(seat.mainDeck)) seat.deckCount = seat.mainDeck.length
    if (Array.isArray(seat.battlefieldCards)) seat.battlefieldCount = seat.battlefieldCards.length
    if (Array.isArray(seat.handCards)) seat.handCount = seat.handCards.length
    if (Array.isArray(seat.graveyardCards)) seat.graveyardCount = seat.graveyardCards.length
    if (Array.isArray(seat.exileCards)) seat.exileCount = seat.exileCards.length

    hydrateSeatCards(ctx, seat)
  }

  if (snapshot.turnState && typeof snapshot.turnState === 'object') {
    const nextTurnState = rehydrateTurnStateHiddenCards(ctx, {
      ...ctx.getTurnState(),
      ...structuredClone(snapshot.turnState),
    })
    ctx.setTurnState(nextTurnState)
  }

  const currentTurnState = ctx.getTurnState()
  if (currentTurnState?.rulesEnabled) {
    refreshBattlefieldRuleEffects(ctx.seats, currentTurnState)
  }
  ctx.syncKnownBattlefieldCardIds()

  if (Array.isArray(snapshot.gameLog)) {
    for (const entry of snapshot.gameLog) {
      if (typeof entry?.message === 'string') {
        ctx.log.appendGameLogEntry(
          entry.message,
          entry.kind === 'life' ? 'life' : 'card',
          typeof entry.turnNumber === 'number' ? entry.turnNumber : currentTurnState.turnNumber,
        )
      }
    }
  }

  ctx.broadcastTable()

  return {
    ok: true,
    turnNumber: currentTurnState?.turnNumber ?? 0,
    seatCount: ctx.seats.length,
    importedFormat: typeof snapshot.format === 'string' ? snapshot.format : null,
    schemaVersion: Number.isSafeInteger(snapshot.schemaVersion) ? snapshot.schemaVersion : null,
  }
}
