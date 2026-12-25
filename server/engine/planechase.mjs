// CR 901: Planechase casual variant, CR 311: Planes, CR 312: Phenomena, CR 701.31: Planeswalk (#401).

import { randomUUID } from 'node:crypto'
import { randomInt } from './random.mjs'
import { getPlayerStatics, refreshBattlefieldRuleEffects } from '../card-rules/statics.mjs'
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { getManaPayment, getLandManaOptionsForGame, spendManaPayment } from '../rules-mana/mana-payment.mjs'
import { tapBasicLandForMana } from '../rules-mana/land-mana-activation.mjs'

export const PLANAR_DIE_FACES = Object.freeze(['planeswalk', 'chaos', 'blank', 'blank', 'blank', 'blank'])

// Curated fallback planes when no catalog is injected (e.g. isolated unit tests).
export const FALLBACK_PLANES = Object.freeze([
  { name: 'Academy at Tolaria West', type_line: 'Plane — Dominaria', oracle_text: 'At the beginning of your end step, if you have no cards in hand, draw seven cards.\nWhenever chaos ensues, discard your hand.' },
  { name: 'Agyrem', type_line: 'Plane — Ravnica', oracle_text: 'Whenever a white creature dies, return it to the battlefield under its owner\'s control at the beginning of the next end step.\nWhenever a nonwhite creature dies, return it to its owner\'s hand at the beginning of the next end step.\nWhenever chaos ensues, creatures can\'t attack you until a player planeswalks.' },
  { name: 'Akoum', type_line: 'Plane — Zendikar', oracle_text: 'Players may cast enchantment spells as though they had flash.\nWhenever chaos ensues, destroy target creature that isn\'t enchanted.' },
  { name: 'Bant', type_line: 'Plane — Alara', oracle_text: 'All creatures have exalted.\nWhenever chaos ensues, put a divinity counter on target green, white, or blue creature. That creature has indestructible for as long as it has a divinity counter on it.' },
  { name: 'Celestine Reef', type_line: 'Plane — Luvion', oracle_text: 'Creatures without flying or islandwalk can\'t attack.\nWhenever chaos ensues, until a player planeswalks, you can\'t lose the game and your opponents can\'t win the game.' },
  { name: 'Edge of Malacol', type_line: 'Plane — Belenon', oracle_text: 'If a creature you control would untap during your untap step, put two +1/+1 counters on it instead.\nWhenever chaos ensues, untap each creature you control.' },
  { name: 'Eloren Wilds', type_line: 'Plane — Shandalar', oracle_text: 'Whenever a player taps a permanent for mana, that player adds one mana of any type that permanent produced.\nWhenever chaos ensues, target player can\'t cast spells until a player planeswalks.' },
  { name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: 'All creatures have vigilance.\nWhenever chaos ensues, creatures you control are indestructible this turn.' },
  { name: 'Goldmeadow', type_line: 'Plane — Lorwyn', oracle_text: 'Whenever a land enters, that land\'s controller creates three 0/1 white Goat creature tokens.\nWhenever chaos ensues, create a 0/1 white Goat creature token.' },
  { name: 'Grixis', type_line: 'Plane — Alara', oracle_text: 'Blue, black, and/or red creature cards in your graveyard have unearth. The unearth cost is equal to the card\'s mana cost.\nWhenever chaos ensues, put target creature card from a graveyard onto the battlefield under your control.' },
  { name: 'Hedron Fields of Agadeem', type_line: 'Plane — Zendikar', oracle_text: 'Creatures with power 7 or greater can\'t attack or block.\nWhenever chaos ensues, create a 7/7 colorless Eldrazi creature token with annihilator 1.' },
  { name: 'Jund', type_line: 'Plane — Alara', oracle_text: 'Whenever a player casts a creature spell that\'s black, red, or green, it gains devour 5.\nWhenever chaos ensues, create two 1/1 red Goblin creature tokens.' },
  { name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.' },
  { name: 'Llanowar', type_line: 'Plane — Dominaria', oracle_text: 'All creatures have "{T}: Add {G}{G}."\nWhenever chaos ensues, untap all creatures you control.' },
  { name: 'Murasa', type_line: 'Plane — Zendikar', oracle_text: 'Whenever a nontoken creature enters, its controller may search their library for a basic land card, put it onto the battlefield tapped, then shuffle.\nWhenever chaos ensues, target land becomes a 4/4 creature that\'s still a land.' },
  { name: 'Naya', type_line: 'Plane — Alara', oracle_text: 'You may play any number of lands on each of your turns.\nWhenever chaos ensues, target red, green, or white creature you control gets +1/+1 until end of turn for each land you control.' },
  { name: 'Otaria', type_line: 'Plane — Dominaria', oracle_text: 'Instant and sorcery cards in graveyards have flashback. The flashback cost is equal to the card\'s mana cost.\nWhenever chaos ensues, take an extra turn after this one.' },
  { name: 'Shiv', type_line: 'Plane — Dominaria', oracle_text: 'All creatures have "{R}: This creature gets +1/+0 until end of turn."\nWhenever chaos ensues, create a 5/5 red Dragon creature token with flying.' },
  { name: 'Skybreen', type_line: 'Plane — Kaldheim', oracle_text: 'Players play with the top card of their libraries revealed.\nSpells that share a card type with the top card of a library can\'t be cast.\nWhenever chaos ensues, target player loses life equal to the number of cards in their hand.' },
  { name: 'Tazeem', type_line: 'Plane — Zendikar', oracle_text: 'Creatures can\'t block.\nWhenever chaos ensues, draw a card for each land you control.' },
])

export function isPlaneCard(card) {
  if (!card || typeof card !== 'object') return false
  return /\bPlane\b/i.test(String(card.type_line ?? ''))
}

export function isPhenomenonCard(card) {
  if (!card || typeof card !== 'object') return false
  return /\bPhenomenon\b/i.test(String(card.type_line ?? ''))
}

export function isPlanarCard(card) {
  return isPlaneCard(card) || isPhenomenonCard(card)
}

function normalizePlanarCard(raw, ownerSeatId = null) {
  return {
    id: raw.id ?? randomUUID(),
    catalogId: raw.catalogId ?? raw.id ?? null,
    name: String(raw.name ?? 'Unknown Plane'),
    type_line: String(raw.type_line ?? 'Plane'),
    oracle_text: String(raw.oracle_text ?? ''),
    imageUrl: String(raw.imageUrl ?? ''),
    scryfall_uri: raw.scryfall_uri ?? '',
    colors: [],
    keywords: [],
    cmc: 0,
    ...(Array.isArray(raw.tokens) && raw.tokens.length > 0 ? { tokens: raw.tokens } : {}),
    ownerSeatId,
    isPlaneCard: isPlaneCard(raw),
    isPhenomenonCard: isPhenomenonCard(raw),
  }
}

function shuffleInPlace(items) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    ;[items[i], items[j]] = [items[j], items[i]]
  }
  return items
}

// CR 901.3 / 901.15a: Build a valid shuffled planar deck with unique English names
// and capped Phenomenon count (at most 2 per player).
export function buildPlanarDeck(catalogCards = null, options = {}) {
  const pool = Array.isArray(catalogCards) && catalogCards.length > 0 ? catalogCards : FALLBACK_PLANES
  const targetSize = Math.max(10, Number.isSafeInteger(options.deckSize) ? options.deckSize : 40)
  const maxPhenomena = Math.max(0, Number.isSafeInteger(options.maxPhenomena) ? options.maxPhenomena : 8)
  const ownerSeatId = Number.isSafeInteger(options.ownerSeatId) ? options.ownerSeatId : null

  const planes = []
  const phenomena = []
  const seen = new Set()
  for (const raw of pool) {
    if (!raw?.name) continue
    const key = String(raw.name).toLocaleLowerCase('en')
    if (seen.has(key)) continue
    seen.add(key)
    if (isPhenomenonCard(raw)) phenomena.push(raw)
    else if (isPlaneCard(raw)) planes.push(raw)
  }

  shuffleInPlace(planes)
  shuffleInPlace(phenomena)

  const chosenPhenomena = phenomena.slice(0, Math.min(maxPhenomena, Math.floor(targetSize / 5)))
  const chosenPlanes = planes.slice(0, Math.max(1, targetSize - chosenPhenomena.length))
  const deck = [...chosenPlanes, ...chosenPhenomena].map((raw) => normalizePlanarCard(raw, ownerSeatId))
  return shuffleInPlace(deck)
}

// CR 901.6: Planar controller is normally the active player; if the current planar
// controller left the game, it stays on the next active seat until turn changes.
export function getPlanarControllerSeatId(seats, turnState) {
  if (!turnState || turnState.planechaseEnabled !== true) return null
  const activeSeat = (seats ?? []).find((s) => s.id === turnState.planarControllerSeatId && !s.isEliminated)
  if (activeSeat) return activeSeat.id
  const fallback = (seats ?? []).find((s) => s.id === turnState.activeSeatId && !s.isEliminated)
  if (fallback) return fallback.id
  const firstAlive = (seats ?? []).find((s) => !s.isEliminated)
  return firstAlive?.id ?? null
}

function getPlanarDeckForSeat(seats, turnState, seatId) {
  if (turnState.planechaseSharedDeck !== false) {
    if (!Array.isArray(turnState.planarDeck)) turnState.planarDeck = []
    return turnState.planarDeck
  }
  const seat = (seats ?? []).find((s) => s.id === seatId)
  if (!seat) return turnState.planarDeck ?? []
  if (!Array.isArray(seat.planarDeck)) seat.planarDeck = []
  return seat.planarDeck
}

function returnCardToOwnerPlanarDeckBottom(seats, turnState, card) {
  if (!card) return
  // CR 901.7a / 311.6 / 312.6: A face-up plane/phenomenon turned face down becomes a new object.
  const resetCard = { ...card, id: randomUUID() }
  if (turnState.planechaseSharedDeck !== false) {
    if (!Array.isArray(turnState.planarDeck)) turnState.planarDeck = []
    turnState.planarDeck.push(resetCard)
    return
  }
  const owner = (seats ?? []).find((s) => s.id === card.ownerSeatId && !s.isEliminated)
  if (owner) {
    if (!Array.isArray(owner.planarDeck)) owner.planarDeck = []
    owner.planarDeck.push(resetCard)
  }
}

// CR 901.5: Initialize planar deck(s) and reveal the starting Plane (skipping Phenomena
// to the bottom with no triggers).
export function initializePlanechaseGame(seats, turnState, options = {}) {
  if (!turnState || turnState.planechaseEnabled !== true) return turnState
  const activeSeats = (seats ?? []).filter((s) => s && !s.isEliminated).sort((a, b) => a.id - b.id)
  const catalogCards = Array.isArray(options.planarCards) ? options.planarCards : null
  const shared = turnState.planechaseSharedDeck !== false

  if (shared) {
    if (!Array.isArray(turnState.planarDeck) || turnState.planarDeck.length === 0) {
      const deckSize = Math.min(40, Math.max(10, activeSeats.length * 10))
      turnState.planarDeck = buildPlanarDeck(catalogCards, {
        deckSize,
        maxPhenomena: activeSeats.length * 2,
      })
    }
  } else {
    for (const seat of activeSeats) {
      if (!Array.isArray(seat.planarDeck) || seat.planarDeck.length === 0) {
        seat.planarDeck = buildPlanarDeck(catalogCards, {
          deckSize: 10,
          maxPhenomena: 2,
          ownerSeatId: seat.id,
        })
      }
    }
  }

  const startingSeatId = Number.isSafeInteger(turnState.activeSeatId)
    ? turnState.activeSeatId
    : (activeSeats[0]?.id ?? null)
  turnState.planarControllerSeatId = startingSeatId
  turnState.planarDieRollsThisTurn = 0
  turnState.lastPlanarDieRoll = null
  turnState.phenomenonAwaitingPlaneswalk = false

  const deck = getPlanarDeckForSeat(seats, turnState, startingSeatId)
  // CR 901.5: Reveal until a Plane card is found (Phenomena go to bottom, no abilities trigger).
  let startingPlane = null
  const maxAttempts = deck.length
  for (let i = 0; i < maxAttempts; i += 1) {
    const top = deck.shift()
    if (!top) break
    if (isPhenomenonCard(top)) {
      deck.push(top)
    } else {
      startingPlane = top
      break
    }
  }

  turnState.activePlanes = startingPlane ? [startingPlane] : []
  return turnState
}

// CR 901.9: First roll special action each turn costs {0}, second {1}, third {2}, etc.
export function getPlanarDieSpecialActionCost(turnState) {
  return Math.max(0, Number.isSafeInteger(turnState?.planarDieRollsThisTurn) ? turnState.planarDieRollsThisTurn : 0)
}

export function canTakePlanarDieSpecialAction(seats, turnState, seatId) {
  if (!turnState || turnState.planechaseEnabled !== true) {
    return { ok: false, error: 'Planechase is not enabled for this game.' }
  }
  if ((!turnState.gameStarted && !(turnState.rulesEnabled === true && (turnState.turnNumber ?? 0) > 0)) || turnState.gameOver) {
    return { ok: false, error: 'The game is not active.' }
  }
  if (seatId !== turnState.activeSeatId) {
    return { ok: false, error: 'Only the active player can roll the planar die as a special action.' }
  }
  if (turnState.prioritySeatId !== null && seatId !== turnState.prioritySeatId) {
    return { ok: false, error: 'You must have priority to roll the planar die.' }
  }
  if (turnState.step !== 'precombatMain' && turnState.step !== 'postcombatMain') {
    return { ok: false, error: 'You can roll the planar die only during a main phase of your turn.' }
  }
  if (Array.isArray(turnState.stack) && turnState.stack.length > 0) {
    return { ok: false, error: 'The stack must be empty to roll the planar die.' }
  }
  const cost = getPlanarDieSpecialActionCost(turnState)
  const seat = (seats ?? []).find((s) => s.id === seatId && !s.isEliminated)
  if (!seat) return { ok: false, error: 'Player seat not found.' }
  if (cost > 0) {
    const payment = getManaPayment(seat, { generic: cost }, undefined, false, false, seats)
    if (!payment) {
      const floating = Object.values(seat.manaCounters ?? {}).reduce((sum, n) => sum + (Number.isSafeInteger(n) && n > 0 ? n : 0), 0)
      const untappedLands = (seat.battlefieldCards ?? []).filter((perm) => {
        if (perm.rotation === 90) return false
        const ch = deriveCardCharacteristics(perm, turnState.continuousEffects ?? [], seats, turnState)
        return /\bLand\b/i.test(ch.typeLine ?? perm.type_line ?? '')
      }).length
      if (floating + untappedLands < cost) {
        return { ok: false, error: `Rolling the planar die again this turn costs {${cost}}.` }
      }
    }
  }
  return { ok: true, cost }
}

export function rollPlanarDieFace() {
  return PLANAR_DIE_FACES[randomInt(PLANAR_DIE_FACES.length)]
}

export function countExtraPlanarDice(seats, turnState, seatId) {
  const statics = getPlayerStatics(seats, turnState, seatId)
  return Math.max(0, Math.min(10, statics?.rollsExtraPlanarDice ?? 0))
}

export function hasPlaneswalkLookTopTwo(seats, turnState, seatId) {
  const statics = getPlayerStatics(seats, turnState, seatId)
  return statics?.planeswalkLookTopTwo === true
}

// CR 901.9b / 311.7: Chaos ensues — emits `chaos-ensues` so active Plane(s)' chaos abilities trigger.
export function triggerChaosEnsues(seats, turnState, seatId, events = []) {
  if (!turnState || turnState.planechaseEnabled !== true) {
    return { ok: true, chaosEnsued: false, planeNames: [] }
  }
  const controllerSeatId = getPlanarControllerSeatId(seats, turnState) ?? seatId
  const activePlanes = Array.isArray(turnState.activePlanes) ? turnState.activePlanes : []
  const planeNames = activePlanes.map((p) => p.name)
  events.push({
    type: 'chaos-ensues',
    seatId: controllerSeatId,
    controllerSeatId,
    triggeredBySeatId: seatId,
    planeNames,
  })
  return { ok: true, chaosEnsued: true, planeNames }
}

// CR 701.31 / 901.11: Put all face-up planes/phenomena on the bottom of their owners'
// planar decks and turn the top card of the planar controller's planar deck face up.
export function performPlaneswalk(seats, turnState, seatId, options = {}, events = []) {
  if (!turnState || turnState.planechaseEnabled !== true) {
    return { ok: false, error: 'Planeswalking is only possible in a Planechase game.' }
  }
  const controllerSeatId = getPlanarControllerSeatId(seats, turnState) ?? seatId
  const deck = getPlanarDeckForSeat(seats, turnState, controllerSeatId)

  // Put currently active face-up planes/phenomena on the bottom of their owners' planar decks.
  const departed = Array.isArray(turnState.activePlanes) ? [...turnState.activePlanes] : []
  turnState.activePlanes = []
  turnState.phenomenonAwaitingPlaneswalk = false
  delete turnState.phenomenonTriggerPendingQueue

  for (const plane of departed) {
    events.push({
      type: 'planeswalked-away',
      seatId: controllerSeatId,
      controllerSeatId,
      planeId: plane.id,
      planeName: plane.name,
      cardId: plane.id,
      cardName: plane.name,
      name: plane.name,
      typeLine: plane.type_line,
      oracleText: plane.oracle_text,
      scryfallUri: plane.scryfall_uri,
      ...(Array.isArray(plane.tokens) ? { tokens: plane.tokens } : {}),
    })
    returnCardToOwnerPlanarDeckBottom(seats, turnState, plane)
  }

  // CR 901.11: Continuous effects and player effects with duration/expires 'untilPlaneswalk' end.
  if (Array.isArray(turnState.continuousEffects)) {
    turnState.continuousEffects = turnState.continuousEffects.filter((eff) => eff.duration !== 'untilPlaneswalk')
  }
  if (Array.isArray(turnState.playerEffects)) {
    turnState.playerEffects = turnState.playerEffects.filter((eff) => eff.duration !== 'untilPlaneswalk' && eff.expires !== 'untilPlaneswalk')
  }
  // Chaotic Aether: ends when a player planeswalks away from a Plane.
  if (departed.some(isPlaneCard) && turnState.chaoticAetherActive === true) {
    turnState.chaoticAetherActive = false
  }
  // Two Streams Facility: per-player planar choices end when planeswalking away.
  if (turnState.planarPlayerChoices && typeof turnState.planarPlayerChoices === 'object') {
    turnState.planarPlayerChoices = {}
  }

  // Susan Foreman replacement (options.putTopIndexOnBottom = 0 or 1):
  if (options.putTopIndexOnBottom === 0 && deck.length >= 2) {
    const skipped = deck.shift()
    deck.push(skipped)
  } else if (options.putTopIndexOnBottom === 1 && deck.length >= 2) {
    const [first, second] = deck.splice(0, 2)
    deck.unshift(first)
    deck.push(second)
  }

  const arrivedCards = Array.isArray(options.arrivedCards) && options.arrivedCards.length > 0
    ? options.arrivedCards
    : (() => {
      const next = deck.shift() ?? null
      return next ? [next] : []
    })()
  if (arrivedCards.length === 0) {
    return { ok: true, departed: departed.map((p) => p.name), arrived: null }
  }

  turnState.activePlanes = arrivedCards
  refreshBattlefieldRuleEffects(seats ?? [], turnState)
  const encounteredPhenomenon = arrivedCards.some((c) => isPhenomenonCard(c))
  if (encounteredPhenomenon) {
    const phenom = arrivedCards.find((c) => isPhenomenonCard(c))
    turnState.phenomenonAwaitingPlaneswalk = true
    turnState.phenomenonTriggerPendingQueue = phenom.id
    events.push({
      type: 'phenomenon-encountered',
      seatId: controllerSeatId,
      controllerSeatId,
      planeId: phenom.id,
      planeName: phenom.name,
      cardId: phenom.id,
      cardName: phenom.name,
      name: phenom.name,
      typeLine: phenom.type_line,
      oracleText: phenom.oracle_text,
      scryfallUri: phenom.scryfall_uri,
      ...(Array.isArray(phenom.tokens) ? { tokens: phenom.tokens } : {}),
    })
  }
  for (const card of arrivedCards) {
    events.push({
      type: 'planeswalked-to',
      seatId: controllerSeatId,
      controllerSeatId,
      planeId: card.id,
      planeName: card.name,
      cardId: card.id,
      cardName: card.name,
      name: card.name,
      typeLine: card.type_line,
      oracleText: card.oracle_text,
      scryfallUri: card.scryfall_uri,
      ...(Array.isArray(card.tokens) ? { tokens: card.tokens } : {}),
      isPhenomenon: isPhenomenonCard(card),
    })
  }
  events.push({
    type: 'planeswalked',
    seatId: controllerSeatId,
    controllerSeatId,
    fromPlanes: departed.map((p) => p.name),
    toPlane: arrivedCards.map((c) => c.name).join(' and '),
    toPlanes: arrivedCards.map((c) => c.name),
    isPhenomenon: encounteredPhenomenon,
  })

  return {
    ok: true,
    departed: departed.map((p) => p.name),
    arrived: arrivedCards[0],
    arrivedCards,
    isPhenomenon: encounteredPhenomenon,
  }
}

// CR 901.8 / 901.9: Roll the planar die (either as the sorcery-speed special action
// or from an effect like Fractured Powerstone).
export function performRollPlanarDie(seats, turnState, seatId, options = {}, events = []) {
  if (!turnState || turnState.planechaseEnabled !== true) {
    return { ok: false, error: 'Planechase is not enabled for this game.' }
  }
  const isSpecialAction = options.isSpecialAction === true
  if (isSpecialAction) {
    const check = canTakePlanarDieSpecialAction(seats, turnState, seatId)
    if (!check.ok) return check
    const seat = (seats ?? []).find((s) => s.id === seatId)
    if (check.cost > 0) {
      let payment = getManaPayment(seat, { generic: check.cost }, undefined, false, false, seats)
      if (!payment && seat) {
        // Auto-tap untapped mana-producing lands if floating mana is insufficient (rollback on failure).
        const savedMana = structuredClone(seat.manaCounters ?? {})
        const savedSnow = structuredClone(seat.snowManaCounters ?? {})
        const savedEot = structuredClone(seat.endOfTurnManaCounters ?? {})
        const savedRestricted = structuredClone(seat.restrictedManaCounters ?? {})
        const savedProvenance = structuredClone(seat.landManaProvenance ?? [])
        const tappedDuringAuto = []
        const tapEvents = []
        const savedPriority = turnState.prioritySeatId
        turnState.prioritySeatId = seat.id
        try {
          for (const perm of [...(seat.battlefieldCards ?? [])]) {
            if (perm.rotation === 90) continue
            const ch = deriveCardCharacteristics(perm, turnState.continuousEffects ?? [], seats, turnState)
            if (!/\bLand\b/i.test(ch.typeLine ?? perm.type_line ?? '')) continue
            const prevRotation = perm.rotation ?? 0
            const manaColors = getLandManaOptionsForGame(perm, seats, turnState)
            const candidates = manaColors.length > 0 ? manaColors : [undefined]
            let res = null
            for (const requestedColor of candidates) {
              res = tapBasicLandForMana(seats, turnState, seat.id, perm.id, requestedColor)
              if (res?.ok) break
            }
            if (res?.ok) {
              tappedDuringAuto.push({ perm, prevRotation })
              if (Array.isArray(res.events)) tapEvents.push(...res.events)
              payment = getManaPayment(seat, { generic: check.cost }, undefined, false, false, seats)
              if (payment) break
            }
          }
        } finally {
          turnState.prioritySeatId = savedPriority
        }
        if (payment) {
          events.push(...tapEvents)
        } else {
          for (const { perm, prevRotation } of tappedDuringAuto) {
            perm.rotation = prevRotation
          }
          seat.manaCounters = savedMana
          seat.snowManaCounters = savedSnow
          seat.endOfTurnManaCounters = savedEot
          seat.restrictedManaCounters = savedRestricted
          seat.landManaProvenance = savedProvenance
        }
      }
      if (!payment) return { ok: false, error: `Cannot pay {${check.cost}} to roll the planar die.` }
      spendManaPayment(seat, payment)
    }
    turnState.planarDieRollsThisTurn = (turnState.planarDieRollsThisTurn ?? 0) + 1
  }

  const extraDice = options.ignoreExtraDice === true ? 0 : countExtraPlanarDice(seats, turnState, seatId)
  const totalDice = 1 + extraDice
  const rolledFaces = Array.isArray(options.forcedFaces) && options.forcedFaces.length > 0
    ? [...options.forcedFaces]
    : Array.from({ length: totalDice }, () => rollPlanarDieFace())

  let keptIndex = 0
  if (rolledFaces.length > 1) {
    if (Number.isSafeInteger(options.chosenFaceIndex)
      && options.chosenFaceIndex >= 0
      && options.chosenFaceIndex < rolledFaces.length) {
      keptIndex = options.chosenFaceIndex
    } else {
      // Default heuristic when not interactively chosen: prefer non-blank (chaos or planeswalk).
      const nonBlankIdx = rolledFaces.findIndex((f) => f !== 'blank')
      keptIndex = nonBlankIdx >= 0 ? nonBlankIdx : 0
    }
  }
  let face = rolledFaces[keptIndex] ?? 'blank'
  // Chaotic Aether (#406): each blank roll of the planar die is a chaos roll until a player planeswalks away from a plane.
  if (face === 'blank' && turnState.chaoticAetherActive === true) {
    face = 'chaos'
  }
  const ignoredFaces = rolledFaces.filter((_, idx) => idx !== keptIndex)

  turnState.lastPlanarDieRoll = {
    seatId,
    face,
    rolledFaces,
    ignoredFaces,
    rollNumber: turnState.planarDieRollsThisTurn ?? 0,
    isSpecialAction,
  }

  events.push({
    type: 'planar-die-rolled',
    seatId,
    controllerSeatId: seatId,
    face,
    rolledFaces,
    ignoredFaces,
    isSpecialAction,
  })
  if (face === 'blank') {
    events.push({
      type: 'planar-die-rolled-blank',
      seatId,
      controllerSeatId: seatId,
      face: 'blank',
      isSpecialAction,
    })
  }
  // CR 901.9d: Triggers "whenever you roll one or more dice", but numerical comparisons ignore it.
  events.push({
    type: 'dice-rolled',
    seatId,
    dieSides: 6,
    isPlanarDie: true,
    planarFace: face,
    results: [],
    result: null,
  })

  if (face === 'chaos') {
    triggerChaosEnsues(seats, turnState, seatId, events)
  } else if (face === 'planeswalk') {
    if (options.resolvePlaneswalkImmediately === true) {
      performPlaneswalk(seats, turnState, seatId, {}, events)
    } else {
      // CR 901.8 / 901.9c: Put the inherent "planeswalking ability" on the stack.
      if (!Array.isArray(turnState.stack)) turnState.stack = []
      turnState.stack.push({
        id: randomUUID(),
        kind: 'triggeredAbility',
        isPlaneswalkingAbility: true,
        controllerSeatId: seatId,
        sourceCardId: turnState.activePlanes?.[0]?.id ?? 'planar-die',
        sourceName: 'Planar Die — Planeswalk',
        label: 'Planeswalk (CR 901.8)',
        instructions: [
          {
            type: 'effectProgram',
            label: 'Planeswalk.',
            program: [{ op: 'planeswalk' }],
          },
        ],
      })
    }
  }

  return {
    ok: true,
    face,
    rolledFaces,
    ignoredFaces,
    nextRollCost: getPlanarDieSpecialActionCost(turnState),
  }
}

// CR 312.7 / 704.6f: If a phenomenon card is face up in the command zone and it isn't
// the source of a triggered ability on the stack, the planar controller planeswalks as an SBA.
export function checkPhenomenonSba(seats, turnState, events = []) {
  if (!turnState || turnState.planechaseEnabled !== true) return false
  const activePlanes = Array.isArray(turnState.activePlanes) ? turnState.activePlanes : []
  const phenomenon = activePlanes.find((card) => isPhenomenonCard(card))
  if (!phenomenon) {
    turnState.phenomenonAwaitingPlaneswalk = false
    delete turnState.phenomenonTriggerPendingQueue
    return false
  }
  // CR 704.6f: Do not SBA-planeswalk away while the Phenomenon's encounter trigger has
  // triggered and is waiting to be queued, choosing targets, or still on the stack.
  const hasTriggerOnStack = (turnState.stack ?? []).some(
    (item) => item?.sourceCardId === phenomenon.id || item?.sourceName === phenomenon.name,
  )
  if (hasTriggerOnStack) {
    if (turnState.phenomenonTriggerPendingQueue === phenomenon.id) {
      delete turnState.phenomenonTriggerPendingQueue
    }
    return false
  }
  if (turnState.phenomenonTriggerPendingQueue === phenomenon.id) return false
  if (turnState.pendingKeywordChoice?.sourceCardId === phenomenon.id) return false
  if (turnState.pendingProcedure?.stackObject?.sourceCardId === phenomenon.id) return false
  // Phenomenon's encounter trigger has left the stack (or had none); planeswalk now!
  const controllerSeatId = getPlanarControllerSeatId(seats, turnState)
  performPlaneswalk(seats, turnState, controllerSeatId, {}, events)
  return true
}

// CR 901.6 / 901.10: When a player leaves the game, transfer planar controller and
// remove objects owned by that player (if per-player planar deck).
export function handlePlayerLeavesPlanechase(seats, turnState, leavingSeatId, events = []) {
  if (!turnState || turnState.planechaseEnabled !== true) return
  const aliveSeats = (seats ?? []).filter((s) => s && !s.isEliminated && s.id !== leavingSeatId).sort((a, b) => a.id - b.id)
  if (turnState.planarControllerSeatId === leavingSeatId) {
    const nextInOrder = aliveSeats.find((s) => s.id > leavingSeatId) ?? aliveSeats[0] ?? null
    turnState.planarControllerSeatId = nextInOrder?.id ?? null
  }
  if (turnState.planechaseSharedDeck === false) {
    const ownedActive = (turnState.activePlanes ?? []).some((p) => p.ownerSeatId === leavingSeatId)
    if (ownedActive && turnState.planarControllerSeatId !== null) {
      turnState.activePlanes = (turnState.activePlanes ?? []).filter((p) => p.ownerSeatId !== leavingSeatId)
      if (turnState.activePlanes.length === 0) {
        performPlaneswalk(seats, turnState, turnState.planarControllerSeatId, {}, events)
      }
    }
  }
}

export function resetPlanarTurnState(turnState, nextActiveSeatId) {
  if (!turnState) return
  turnState.planarDieRollsThisTurn = 0
  if (turnState.planechaseEnabled === true && Number.isSafeInteger(nextActiveSeatId)) {
    turnState.planarControllerSeatId = nextActiveSeatId
  }
}
