import { existsSync, readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { serializeSeatsForSave } from './seat-persistence.mjs'
import { buildNormalizedTurnState } from './turn-state-persistence.mjs'
import { writeFileAtomicSync } from '../util/atomic-file.mjs'

const REPLAY_SCHEMA_VERSION = 1

const ZONE_KEYS = [
  'mainDeck',
  'sideboardCards',
  'handCards',
  'battlefieldCards',
  'graveyardCards',
  'exileCards',
  'attractionPile',
  'junkyardCards',
  'contraptionPile',
  'scrapyardCards',
]

// Dynamic per-card fields stripped from the static cardsById base definition
// so base entries stay small and mostly immutable across frames.
const DYNAMIC_CARD_KEYS = new Set([
  'tapped',
  'x',
  'y',
  'rotation',
  'isFlipped',
  'isTransformed',
  'isMorphedFaceDown',
  'isMegamorphFaceDown',
  'isDisguisedFaceDown',
  'isCloakedFaceDown',
  'isManifestedFaceDown',
  'isIllusionaryMaskFaceDown',
  'isArtifactCreature55FaceDown',
  'isForestLandFaceDown',
  'isCybershipCybermanFaceDown',
  'isHorrorFaceDown',
  'isMagarFaceDown',
  'isFaceDown',
  'faceDown',
  'exiledFaceDown',
  'isMonstrous',
  'monstrous',
  'isRenowned',
  'renowned',
  'isSuspected',
  'suspected',
  'saddled',
  'saddledTurnNumber',
  'ringBearer',
  'exerted',
  'summoningSick',
  'enteredTurnNumber',
  'battlefieldTimestamp',
  'battlefieldExits',
  'damageMarked',
  'deathtouchDamageMarked',
  'counters',
  'plusOneCounters',
  'minusOneCounters',
  'showPlusOneCounters',
  'numberCounter',
  'showNumberCounter',
  'powerModifier',
  'toughnessModifier',
  'showPowerToughness',
  'loreCounters',
  'loyaltyCounters',
  'defenseCounters',
  'showDefenseCounters',
  'chargeCounters',
  'timeCounters',
  'shieldCounters',
  'stunCounters',
  'oilCounters',
  'finalityCounters',
  'attachedToCardId',
  'pairedCardId',
  'dungeonRoom',
  'dungeonCompleted',
  'stickers',
  'nameStickers',
  'conspiracyAgenda',
  'secretChoice',
  'chosenCreatureType',
  'chosenColor',
  'chosenBasicLandType',
  'chosenLandName',
  'namedCard',
  'attractionLights',
  'sprocket',
  'turnFaceUpCost',
  'foretoldTurnNumber',
  'plottedTurnNumber',
])

const SEAT_SCALAR_KEYS = [
  'id',
  'occupied',
  'isAi',
  'aiConfig',
  'playerName',
  'playerId',
  'lifeTotal',
  'isEliminated',
  'speed',
  'commanderDamage',
  'commanderDamageByCardId',
  'manaCounters',
  'restrictedManaCounters',
  'snowManaCounters',
  'commandCounters',
  'commanderCount',
  'partnerCount',
  'commanderCastCounts',
  'companionHasBeenCast',
  'poisonCounters',
  'energyCounters',
  'experienceCounters',
  'radCounters',
  'ticketCounters',
  'acornCounters',
  'hasCityBlessing',
  'hasEnduringStory',
  'stickerSheets',
  'crankSprocket',
  'lastAttractionRoll',
  'startingDeckSize',
  'openingHandLockedIn',
  'completedDungeonNames',
  'cycledCardNames',
]

function shallowCloneJson(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

function valuesEqual(a, b) {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  return JSON.stringify(a) === JSON.stringify(b)
}

function splitStaticAndDynamicCard(card) {
  const staticPart = {}
  const dynamicPart = {}
  for (const key of Object.keys(card)) {
    const val = card[key]
    if (val === undefined) continue
    if (DYNAMIC_CARD_KEYS.has(key)) {
      dynamicPart[key] = val
    } else {
      staticPart[key] = val
    }
  }
  return { staticPart, dynamicPart }
}

function registerCardAndComputeOverride(cardsById, card) {
  if (!card || typeof card !== 'object' || typeof card.id !== 'string' || card.id.length === 0) {
    return null
  }
  const { staticPart, dynamicPart } = splitStaticAndDynamicCard(card)
  if (!Object.prototype.hasOwnProperty.call(cardsById, card.id)) {
    cardsById[card.id] = shallowCloneJson(staticPart)
    return Object.keys(dynamicPart).length > 0 ? shallowCloneJson(dynamicPart) : null
  }

  const base = cardsById[card.id]
  const override = {}
  for (const key of Object.keys(staticPart)) {
    if (!valuesEqual(base[key], staticPart[key])) {
      override[key] = shallowCloneJson(staticPart[key])
    }
  }
  for (const key of Object.keys(dynamicPart)) {
    override[key] = shallowCloneJson(dynamicPart[key])
  }
  const deleted = []
  for (const key of Object.keys(base)) {
    if (key === 'id') continue
    if (
      !Object.prototype.hasOwnProperty.call(staticPart, key)
      && !Object.prototype.hasOwnProperty.call(dynamicPart, key)
    ) {
      deleted.push(key)
    }
  }
  if (deleted.length > 0) {
    override.__deleted = deleted
  }
  return Object.keys(override).length > 0 ? override : null
}

function serializeReplaySeat(cardsById, seat) {
  const out = {}
  for (const key of SEAT_SCALAR_KEYS) {
    if (seat[key] !== undefined) {
      out[key] = shallowCloneJson(seat[key])
    }
  }
  if (Array.isArray(seat.sideboard) && seat.sideboard.length > 0) {
    out.sideboard = shallowCloneJson(seat.sideboard)
  }
  out.occupied = seat.resumeToken !== null || seat.occupied === true
  out.zones = {}
  const cardOverrides = {}

  for (const zoneKey of ZONE_KEYS) {
    const list = Array.isArray(seat[zoneKey]) ? seat[zoneKey] : []
    const ids = []
    for (const card of list) {
      const override = registerCardAndComputeOverride(cardsById, card)
      if (!card || typeof card.id !== 'string' || card.id.length === 0) continue
      ids.push(card.id)
      if (override) cardOverrides[card.id] = override
    }
    out.zones[zoneKey] = ids
  }

  if (seat.commanderCard && typeof seat.commanderCard.id === 'string') {
    const override = registerCardAndComputeOverride(cardsById, seat.commanderCard)
    out.commanderId = seat.commanderCard.id
    if (override) cardOverrides[seat.commanderCard.id] = override
  } else {
    out.commanderId = null
  }

  if (seat.partnerCommanderCard && typeof seat.partnerCommanderCard.id === 'string') {
    const override = registerCardAndComputeOverride(cardsById, seat.partnerCommanderCard)
    out.partnerCommanderId = seat.partnerCommanderCard.id
    if (override) cardOverrides[seat.partnerCommanderCard.id] = override
  } else {
    out.partnerCommanderId = null
  }

  if (seat.companionCard && typeof seat.companionCard.id === 'string') {
    const override = registerCardAndComputeOverride(cardsById, seat.companionCard)
    out.companionId = seat.companionCard.id
    if (override) cardOverrides[seat.companionCard.id] = override
  } else {
    out.companionId = null
  }

  if (Array.isArray(seat.phasedOutPermanentGroups) && seat.phasedOutPermanentGroups.length > 0) {
    const groups = []
    for (const group of seat.phasedOutPermanentGroups) {
      if (!group || typeof group !== 'object' || !Array.isArray(group.cards)) continue
      const entries = []
      for (const entry of group.cards) {
        const card = entry?.card && typeof entry.card === 'object' ? entry.card : entry
        if (!card || typeof card.id !== 'string' || card.id.length === 0) continue
        const override = registerCardAndComputeOverride(cardsById, card)
        if (override) cardOverrides[card.id] = override
        entries.push({
          controllerSeatId: Number.isSafeInteger(entry?.controllerSeatId) ? entry.controllerSeatId : seat.id,
          battlefieldIndex: Number.isSafeInteger(entry?.battlefieldIndex) ? entry.battlefieldIndex : 0,
          cardId: card.id,
        })
      }
      if (entries.length > 0) {
        groups.push({
          id: typeof group.id === 'string' ? group.id : `phased-${groups.length + 1}`,
          ...(Number.isSafeInteger(group.ferrisWheelSeatId) ? { ferrisWheelSeatId: group.ferrisWheelSeatId } : {}),
          ...(typeof group.sourceCardId === 'string' ? { sourceCardId: group.sourceCardId } : {}),
          cards: entries,
        })
      }
    }
    if (groups.length > 0) {
      out.phasedOutGroups = groups
    }
  }

  if (Object.keys(cardOverrides).length > 0) {
    out.cardOverrides = cardOverrides
  }
  return out
}

function formatReplayLabel(turnState, seats, { isFinal = false } = {}) {
  const turn = Number.isSafeInteger(turnState?.turnNumber) ? turnState.turnNumber : 0
  if (isFinal || turnState?.gameOver === true) {
    const winner = seats.find((s) => s.id === turnState?.winnerSeatId)
    return winner?.playerName
      ? `Turn ${turn} · Final (${winner.playerName} won)`
      : `Turn ${turn} · Final`
  }
  const active = seats.find((s) => s.id === turnState?.activeSeatId)
  const seatLabel = active?.playerName || (active ? `Seat ${active.id}` : 'Table')
  return `Turn ${turn} · ${seatLabel}`
}

function computeFrameTurnKey(frame) {
  const turnNumber = Number.isSafeInteger(frame?.turnNumber) ? frame.turnNumber : 0
  const activeSeatId = Number.isSafeInteger(frame?.activeSeatId) ? frame.activeSeatId : null
  const isFinal = frame?.turnState?.gameOver === true
  return isFinal ? `final:${turnNumber}` : `${turnNumber}:${activeSeatId ?? 'none'}`
}

export function createReplayRecorder({ tableId = 'default' } = {}) {
  let cardsById = {}
  let frames = []
  let lastTurnKey = null

  function reset() {
    cardsById = {}
    frames = []
    lastTurnKey = null
  }

  function buildFramePayload({ seats, turnState, gameLog = [], label = null }, index) {
    const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0
    const activeSeatId = Number.isSafeInteger(turnState.activeSeatId) ? turnState.activeSeatId : null
    const isFinal = turnState.gameOver === true
    const savedSeats = serializeSeatsForSave(seats)
    const serializedSeats = savedSeats.map((seat) => serializeReplaySeat(cardsById, seat))
    const normalizedTurnState = shallowCloneJson(buildNormalizedTurnState(turnState))
    return {
      index,
      turnNumber,
      activeSeatId,
      step: typeof turnState.step === 'string' ? turnState.step : null,
      label: label || formatReplayLabel(turnState, seats, { isFinal }),
      timestamp: Date.now(),
      gameLogLength: Array.isArray(gameLog) ? gameLog.length : 0,
      seats: serializedSeats,
      turnState: normalizedTurnState,
    }
  }

  function recordFrame({ seats, turnState, gameLog = [], label = null, force = false } = {}) {
    if (!Array.isArray(seats) || !turnState || typeof turnState !== 'object') return false
    const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0
    const activeSeatId = Number.isSafeInteger(turnState.activeSeatId) ? turnState.activeSeatId : null
    const isFinal = turnState.gameOver === true
    const turnKey = isFinal ? `final:${turnNumber}` : `${turnNumber}:${activeSeatId ?? 'none'}`

    if (!force && frames.length > 0) {
      // If state rewound (e.g. from final back to active, or to an earlier turnNumber),
      // drop invalidated future frames first.
      while (frames.length > 0) {
        const tail = frames[frames.length - 1]
        const tailIsFinal = tail.turnState?.gameOver === true
        if ((tailIsFinal && !isFinal) || tail.turnNumber > turnNumber) {
          frames.pop()
        } else {
          break
        }
      }
      lastTurnKey = frames.length > 0 ? computeFrameTurnKey(frames[frames.length - 1]) : null

      if (turnKey === lastTurnKey && frames.length > 0) {
        const targetIndex = frames.length - 1
        frames[targetIndex] = buildFramePayload({ seats, turnState, gameLog, label }, targetIndex)
        return false
      }
    }

    lastTurnKey = turnKey
    const frame = buildFramePayload({ seats, turnState, gameLog, label }, frames.length)
    frames.push(frame)
    return true
  }

  function rewindTo({ seats, turnState, gameLog = [] } = {}) {
    if (!Array.isArray(seats) || !turnState || typeof turnState !== 'object') return false
    if (frames.length === 0) return false
    const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0
    const activeSeatId = Number.isSafeInteger(turnState.activeSeatId) ? turnState.activeSeatId : null
    const isFinal = turnState.gameOver === true
    const targetKey = isFinal ? `final:${turnNumber}` : `${turnNumber}:${activeSeatId ?? 'none'}`

    // Locate the matching frame from the end, or pop any frames past turnNumber.
    let matchIndex = -1
    for (let i = frames.length - 1; i >= 0; i -= 1) {
      if (computeFrameTurnKey(frames[i]) === targetKey) {
        matchIndex = i
        break
      }
    }
    if (matchIndex >= 0) {
      frames.length = matchIndex + 1
      lastTurnKey = targetKey
      frames[matchIndex] = buildFramePayload({ seats, turnState, gameLog }, matchIndex)
      return true
    }
    while (frames.length > 0) {
      const tail = frames[frames.length - 1]
      if ((tail.turnState?.gameOver === true && !isFinal) || tail.turnNumber > turnNumber) {
        frames.pop()
      } else {
        break
      }
    }
    lastTurnKey = frames.length > 0 ? computeFrameTurnKey(frames[frames.length - 1]) : null
    return true
  }

  function hydrateFromJSON(saved) {
    if (!saved || typeof saved !== 'object' || !Array.isArray(saved.frames)) return false
    cardsById = saved.cardsById && typeof saved.cardsById === 'object' && !Array.isArray(saved.cardsById)
      ? shallowCloneJson(saved.cardsById)
      : {}
    frames = saved.frames.map((frame, index) => ({
      ...shallowCloneJson(frame),
      index,
    }))
    lastTurnKey = frames.length > 0 ? computeFrameTurnKey(frames[frames.length - 1]) : null
    return true
  }

  function toJSON() {
    return {
      schemaVersion: REPLAY_SCHEMA_VERSION,
      tableId,
      cardsById,
      frames,
    }
  }

  function saveGzippedSync(filePath) {
    if (!filePath || frames.length === 0) return null
    const json = JSON.stringify(toJSON())
    const compressed = gzipSync(Buffer.from(json, 'utf8'))
    writeFileAtomicSync(filePath, compressed)
    return {
      frameCount: frames.length,
      cardCount: Object.keys(cardsById).length,
      rawBytes: Buffer.byteLength(json, 'utf8'),
      gzipBytes: compressed.length,
    }
  }

  return {
    reset,
    recordFrame,
    rewindTo,
    hydrateFromJSON,
    toJSON,
    saveGzippedSync,
    get frameCount() { return frames.length },
    get cardCount() { return Object.keys(cardsById).length },
  }
}

export function loadReplayGzipped(filePath) {
  if (!filePath || !existsSync(filePath)) return null
  try {
    const compressed = readFileSync(filePath)
    const json = gunzipSync(compressed).toString('utf8')
    const parsed = JSON.parse(json)
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.frames)) return null
    return parsed
  } catch {
    return null
  }
}

export function getReplaySummary(replay) {
  if (!replay || !Array.isArray(replay.frames)) return null
  return {
    schemaVersion: replay.schemaVersion ?? REPLAY_SCHEMA_VERSION,
    tableId: replay.tableId ?? null,
    frameCount: replay.frames.length,
    cardCount: replay.cardsById ? Object.keys(replay.cardsById).length : 0,
    frames: replay.frames.map((frame, index) => ({
      index,
      turnNumber: frame.turnNumber ?? 0,
      activeSeatId: frame.activeSeatId ?? null,
      step: frame.step ?? null,
      label: frame.label ?? `Frame ${index + 1}`,
      timestamp: frame.timestamp ?? 0,
      gameLogLength: frame.gameLogLength ?? 0,
    })),
  }
}

function hydrateReplayCard(cardsById, cardId, overrides) {
  const base = cardsById?.[cardId]
  if (!base) return null
  const override = overrides?.[cardId]
  if (!override) return shallowCloneJson(base)
  const { __deleted, ...restOverride } = override
  const hydrated = shallowCloneJson({ ...base, ...restOverride })
  if (Array.isArray(__deleted)) {
    for (const key of __deleted) {
      delete hydrated[key]
    }
  }
  return hydrated
}

function reconstructSideboardSummary(sideboardCards) {
  if (!Array.isArray(sideboardCards) || sideboardCards.length === 0) return []
  const byName = new Map()
  for (const card of sideboardCards) {
    if (!card || typeof card.name !== 'string') continue
    const existing = byName.get(card.name)
    if (existing) {
      existing.quantity += 1
    } else {
      byName.set(card.name, {
        name: card.name,
        type_line: card.type_line ?? '',
        ...(card.imageUrl ? { imageUrl: card.imageUrl } : {}),
        ...(card.scryfall_uri ? { scryfall_uri: card.scryfall_uri } : {}),
        quantity: 1,
      })
    }
  }
  return [...byName.values()]
}

export function reconstructReplayFrame(replay, index) {
  if (!replay || !Array.isArray(replay.frames)) return null
  if (!Number.isSafeInteger(index) || index < 0 || index >= replay.frames.length) return null
  const frame = replay.frames[index]
  const cardsById = replay.cardsById ?? {}

  const seats = (frame.seats ?? []).map((seat) => {
    const overrides = seat.cardOverrides ?? {}
    const rebuilt = {
      id: seat.id,
      occupied: seat.occupied === true,
      isAi: seat.isAi === true,
      ...(seat.isAi === true && seat.aiConfig && typeof seat.aiConfig === 'object'
        ? { aiConfig: shallowCloneJson(seat.aiConfig) }
        : {}),
      aiDifficulty: seat.isAi === true ? (seat.aiConfig?.difficulty ?? seat.aiDifficulty ?? null) : null,
      playerName: seat.playerName ?? `Player ${seat.id}`,
      playerId: seat.playerId ?? null,
      ownerSocketId: null,
      resumeToken: seat.occupied === true ? 'replay' : null,
      lifeTotal: seat.lifeTotal ?? 40,
      isEliminated: seat.isEliminated === true,
      speed: seat.speed ?? 0,
      commanderDamage: seat.commanderDamage ? shallowCloneJson(seat.commanderDamage) : {},
      ...(seat.commanderDamageByCardId
        ? { commanderDamageByCardId: shallowCloneJson(seat.commanderDamageByCardId) }
        : {}),
      manaCounters: seat.manaCounters
        ? shallowCloneJson(seat.manaCounters)
        : { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      ...(seat.restrictedManaCounters
        ? { restrictedManaCounters: shallowCloneJson(seat.restrictedManaCounters) }
        : {}),
      ...(seat.snowManaCounters
        ? { snowManaCounters: shallowCloneJson(seat.snowManaCounters) }
        : {}),
      commandCounters: seat.commandCounters ?? {
        commander: seat.commanderCount ?? 0,
        partner: seat.partnerCount ?? 0,
      },
      commanderCount: seat.commanderCount ?? seat.commandCounters?.commander ?? 0,
      partnerCount: seat.partnerCount ?? seat.commandCounters?.partner ?? 0,
      commanderCastCounts: seat.commanderCastCounts ? shallowCloneJson(seat.commanderCastCounts) : {},
      companionHasBeenCast: seat.companionHasBeenCast === true,
      poisonCounters: seat.poisonCounters ?? 0,
      energyCounters: seat.energyCounters ?? 0,
      experienceCounters: seat.experienceCounters ?? 0,
      radCounters: seat.radCounters ?? 0,
      ticketCounters: seat.ticketCounters ?? 0,
      acornCounters: seat.acornCounters ?? 0,
      hasCityBlessing: seat.hasCityBlessing === true,
      ...(seat.hasEnduringStory === true ? { hasEnduringStory: true } : {}),
      ...(Array.isArray(seat.stickerSheets) && seat.stickerSheets.length > 0
        ? { stickerSheets: [...seat.stickerSheets] }
        : {}),
      ...(Number.isSafeInteger(seat.crankSprocket) ? { crankSprocket: seat.crankSprocket } : {}),
      ...(seat.lastAttractionRoll ? { lastAttractionRoll: shallowCloneJson(seat.lastAttractionRoll) } : {}),
      ...(Number.isSafeInteger(seat.startingDeckSize) ? { startingDeckSize: seat.startingDeckSize } : {}),
      ...(seat.openingHandLockedIn === true ? { openingHandLockedIn: true } : {}),
      ...(Array.isArray(seat.completedDungeonNames) ? { completedDungeonNames: [...seat.completedDungeonNames] } : {}),
      ...(seat.cycledCardNames ? { cycledCardNames: shallowCloneJson(seat.cycledCardNames) } : {}),
      commanderCard: seat.commanderId ? hydrateReplayCard(cardsById, seat.commanderId, overrides) : null,
      partnerCommanderCard: seat.partnerCommanderId
        ? hydrateReplayCard(cardsById, seat.partnerCommanderId, overrides)
        : null,
      companionCard: seat.companionId ? hydrateReplayCard(cardsById, seat.companionId, overrides) : null,
      phasedOutPermanentGroups: [],
    }
    for (const zoneKey of ZONE_KEYS) {
      const ids = Array.isArray(seat.zones?.[zoneKey]) ? seat.zones[zoneKey] : []
      rebuilt[zoneKey] = ids
        .map((id) => hydrateReplayCard(cardsById, id, overrides))
        .filter(Boolean)
    }
    // Legacy backward compatibility: older replay files stored `zones.sideboard`
    if (rebuilt.sideboardCards.length === 0 && Array.isArray(seat.zones?.sideboard) && seat.zones.sideboard.length > 0) {
      rebuilt.sideboardCards = seat.zones.sideboard
        .map((id) => hydrateReplayCard(cardsById, id, overrides))
        .filter(Boolean)
    }
    rebuilt.sideboard = Array.isArray(seat.sideboard)
      ? shallowCloneJson(seat.sideboard)
      : reconstructSideboardSummary(rebuilt.sideboardCards)

    if (Array.isArray(seat.phasedOutGroups)) {
      rebuilt.phasedOutPermanentGroups = seat.phasedOutGroups
        .map((group) => {
          const cards = (group?.cards ?? [])
            .map((entry) => {
              const card = entry?.cardId ? hydrateReplayCard(cardsById, entry.cardId, overrides) : null
              if (!card) return null
              return {
                controllerSeatId: Number.isSafeInteger(entry.controllerSeatId) ? entry.controllerSeatId : rebuilt.id,
                battlefieldIndex: Number.isSafeInteger(entry.battlefieldIndex) ? entry.battlefieldIndex : 0,
                card,
              }
            })
            .filter(Boolean)
          if (cards.length === 0) return null
          return {
            id: group.id,
            ...(Number.isSafeInteger(group.ferrisWheelSeatId) ? { ferrisWheelSeatId: group.ferrisWheelSeatId } : {}),
            ...(typeof group.sourceCardId === 'string' ? { sourceCardId: group.sourceCardId } : {}),
            cards,
          }
        })
        .filter(Boolean)
    }

    rebuilt.deckCount = rebuilt.mainDeck.length
    rebuilt.handCount = rebuilt.handCards.length
    rebuilt.graveyardCount = rebuilt.graveyardCards.length
    rebuilt.exileCount = rebuilt.exileCards.length
    rebuilt.battlefieldCount = rebuilt.battlefieldCards.length
    return rebuilt
  })

  return {
    index,
    turnNumber: frame.turnNumber ?? 0,
    activeSeatId: frame.activeSeatId ?? null,
    step: frame.step ?? null,
    label: frame.label ?? `Frame ${index + 1}`,
    timestamp: frame.timestamp ?? 0,
    gameLogLength: frame.gameLogLength ?? 0,
    seats,
    turnState: frame.turnState ? shallowCloneJson(frame.turnState) : {},
  }
}
