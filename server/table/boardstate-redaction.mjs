import { ATTRACTION_METADATA_BY_NAME, CONTRAPTION_METADATA_BY_NAME } from '../engine/supplemental-card-metadata.mjs'
import { getRedactedFaceDownStackLabel, isFaceDownStackItem } from '../faces/face-down-identity.mjs'
import { isCardFaceDown } from '../view/visibility-rules.mjs'
import { serializeTurnStateForSave } from './turn-state-persistence.mjs'

export const SUPPLEMENTAL_BY_CATALOG_ID = new Map([
  ...Object.entries(ATTRACTION_METADATA_BY_NAME).map(([name, meta]) => [meta.catalogId, { name, ...meta }]),
  ...Object.entries(CONTRAPTION_METADATA_BY_NAME).map(([name, meta]) => [meta.catalogId, { name, ...meta }]),
])

export function sanitizeForJson(value, seen = new WeakSet()) {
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

export function resolveCatalogIdForCard(card, cardCatalog) {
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
export function toObfuscatedHiddenCard(card, cardCatalog) {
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

export function sanitizePublicCardForExport(card, cardCatalog) {
  if (!card || typeof card !== 'object') return card
  if (isCardFaceDown(card)) return toObfuscatedHiddenCard(card, cardCatalog)
  const copy = { ...card }
  if (copy.conspiracyAgenda && copy.conspiracyAgenda?.revealed !== true) {
    delete copy.conspiracyAgenda
  }
  if (copy.secretChoice && copy.secretChoice.revealed !== true) {
    copy.secretChoice = { kind: copy.secretChoice.kind, revealed: false }
  }
  return sanitizeForJson(copy)
}

export function sanitizePhasedGroupsForExport(groups, cardCatalog) {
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

export function collectHiddenCardIdentitySets(seats, turnState) {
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

export function scrubPendingChoicePayload(payload, hiddenIds, hiddenNames, cardCatalog) {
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

export function sanitizeSeatForExport(seat, cardCatalog, hiddenIdentity = null) {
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

export function sanitizeTurnStateForExport(turnState, cardCatalog, hiddenIdentity = null) {
  if (!turnState || typeof turnState !== 'object') return sanitizeForJson(turnState)
  const hiddenIds = hiddenIdentity?.hiddenIds ?? new Set()
  const hiddenNames = hiddenIdentity?.hiddenNames ?? new Set()
  const copy = { ...serializeTurnStateForSave(turnState) }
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

export function toCompactCardSpec(card, cardCatalog, forceHidden = false) {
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
  if (card.conspiracyAgenda?.revealed === true) spec.conspiracyAgenda = sanitizeForJson(card.conspiracyAgenda)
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
