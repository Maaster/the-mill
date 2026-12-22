import type { RulesStackObject, SeatSnapshot } from '../models.ts'
import { iterCardsAcrossSeats, sanitizeCardImageUrl } from '../domain/card-lookup.ts'

type CardZoneKind =
  | 'battlefield'
  | 'hand'
  | 'graveyard'
  | 'exile'
  | 'library'
  | 'command'
  | 'stack'
  | 'phasedOut'

type CardZoneEntry = {
  cardId: string
  zone: CardZoneKind
  seatId: number
  imageUrl: string
  isFaceDown: boolean
}

type ZoneTransition = {
  cardId: string
  fromZone: CardZoneKind
  fromSeatId: number
  toZone: CardZoneKind
  toSeatId: number
  imageUrl: string
  isFaceDown: boolean
}

const MAX_CONCURRENT_ANIMATIONS = 12
const MASS_RESET_THRESHOLD = 28

export function captureZoneSnapshot(
  seats: readonly SeatSnapshot[],
  stack: readonly RulesStackObject[] = [],
): Map<string, CardZoneEntry> {
  const entries = new Map<string, CardZoneEntry>()

  for (const entry of iterCardsAcrossSeats(seats)) {
    const { card, seat, zone } = entry
    if (zone === 'battlefield') {
      const isFaceDown = card.isFlipped === true && card.faceDownIdentityVisible !== true
      entries.set(card.id, {
        cardId: card.id,
        zone: 'battlefield',
        seatId: seat.id,
        imageUrl: isFaceDown ? '/card-back.webp' : (card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl),
        isFaceDown,
      })
    } else if (zone === 'hand') {
      entries.set(card.id, {
        cardId: card.id,
        zone: 'hand',
        seatId: seat.id,
        imageUrl: card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl,
        isFaceDown: false,
      })
    } else if (zone === 'graveyard') {
      entries.set(card.id, {
        cardId: card.id,
        zone: 'graveyard',
        seatId: seat.id,
        imageUrl: card.imageUrl,
        isFaceDown: false,
      })
    } else if (zone === 'exile') {
      const isFaceDown = card.imageUrl === '/card-back.webp'
      entries.set(card.id, {
        cardId: card.id,
        zone: 'exile',
        seatId: seat.id,
        imageUrl: card.imageUrl,
        isFaceDown,
      })
    } else if (zone === 'phasedOut') {
      entries.set(card.id, {
        cardId: card.id,
        zone: 'phasedOut',
        seatId: seat.id,
        imageUrl: card.imageUrl,
        isFaceDown: card.isFlipped === true,
      })
    } else if (zone === 'commander' || zone === 'partnerCommander' || zone === 'companion') {
      entries.set(card.id, {
        cardId: card.id,
        zone: 'command',
        seatId: seat.id,
        imageUrl: card.imageUrl,
        isFaceDown: false,
      })
    } else if (zone === 'library') {
      entries.set(card.id, {
        cardId: card.id,
        zone: 'library',
        seatId: seat.id,
        imageUrl: card.imageUrl,
        isFaceDown: false,
      })
    }
  }

  for (const item of stack) {
    const cardId = item.cardSnapshot?.id ?? item.sourceCardId ?? item.id
    const isFaceDown = item.morphCast === true || item.disguiseCast === true || item.cardSnapshot?.imageUrl === '/card-back.webp'
    const imageUrl = isFaceDown
      ? '/card-back.webp'
      : item.cardSnapshot?.imageUrl || '/card-back.webp'
    // Stack overrides card snapshot if source card moved onto stack.
    entries.set(cardId, {
      cardId,
      zone: 'stack',
      seatId: item.controllerSeatId,
      imageUrl,
      isFaceDown,
    })
  }

  return entries
}

export function detectZoneTransitions(
  prev: ReadonlyMap<string, CardZoneEntry>,
  next: ReadonlyMap<string, CardZoneEntry>,
  prevSeats: readonly SeatSnapshot[] = [],
  nextSeats: readonly SeatSnapshot[] = [],
): ZoneTransition[] {
  if (prev.size === 0 && prevSeats.length === 0) return []

  const transitions: ZoneTransition[] = []

  // 1. Cards present in both snapshots that changed zone or controlling seat.
  for (const [cardId, nextEntry] of next) {
    const prevEntry = prev.get(cardId)
    if (prevEntry) {
      if (prevEntry.zone !== nextEntry.zone || prevEntry.seatId !== nextEntry.seatId) {
        transitions.push({
          cardId,
          fromZone: prevEntry.zone,
          fromSeatId: prevEntry.seatId,
          toZone: nextEntry.zone,
          toSeatId: nextEntry.seatId,
          imageUrl: nextEntry.imageUrl || prevEntry.imageUrl,
          isFaceDown: nextEntry.isFaceDown,
        })
      }
      continue
    }

    // 2. Newly visible cards that came from a hidden zone (Library -> Hand / Battlefield / Graveyard / Exile / Stack).
    const prevSeat = prevSeats.find((s) => s.id === nextEntry.seatId)
    const nextSeat = nextSeats.find((s) => s.id === nextEntry.seatId)
    if (!prevSeat || !nextSeat) continue

    const deckDecreased = nextSeat.deckCount < prevSeat.deckCount
    const handDecreased = nextSeat.handCount < prevSeat.handCount

    if (nextEntry.zone === 'hand' && deckDecreased) {
      transitions.push({
        cardId,
        fromZone: 'library',
        fromSeatId: nextEntry.seatId,
        toZone: 'hand',
        toSeatId: nextEntry.seatId,
        imageUrl: nextEntry.imageUrl,
        isFaceDown: false,
      })
    } else if ((nextEntry.zone === 'graveyard' || nextEntry.zone === 'exile' || nextEntry.zone === 'battlefield' || nextEntry.zone === 'stack')) {
      if (handDecreased && !nextSeat.isMine) {
        transitions.push({
          cardId,
          fromZone: 'hand',
          fromSeatId: nextEntry.seatId,
          toZone: nextEntry.zone,
          toSeatId: nextEntry.seatId,
          imageUrl: nextEntry.imageUrl,
          isFaceDown: nextEntry.isFaceDown,
        })
      } else if (deckDecreased) {
        transitions.push({
          cardId,
          fromZone: 'library',
          fromSeatId: nextEntry.seatId,
          toZone: nextEntry.zone,
          toSeatId: nextEntry.seatId,
          imageUrl: nextEntry.imageUrl,
          isFaceDown: nextEntry.isFaceDown,
        })
      }
    }
  }

  // 3. Opponent drew a card (handCount increased & deckCount decreased, card ID hidden).
  for (const nextSeat of nextSeats) {
    if (nextSeat.isMine) continue
    const prevSeat = prevSeats.find((s) => s.id === nextSeat.id)
    if (!prevSeat) continue
    const drawn = Math.min(
      Math.max(0, nextSeat.handCount - prevSeat.handCount),
      Math.max(0, prevSeat.deckCount - nextSeat.deckCount),
    )
    for (let i = 0; i < Math.min(drawn, 3); i++) {
      transitions.push({
        cardId: `opponent-draw-${nextSeat.id}-${i}`,
        fromZone: 'library',
        fromSeatId: nextSeat.id,
        toZone: 'hand',
        toSeatId: nextSeat.id,
        imageUrl: '/card-back.webp',
        isFaceDown: true,
      })
    }
  }

  // Suppress bulk animations during full deck import / board reset / mulligan shuffle.
  if (transitions.length >= MASS_RESET_THRESHOLD) return []
  return transitions.slice(0, MAX_CONCURRENT_ANIMATIONS)
}

function getRectIfVisible(element: Element | null): DOMRect | null {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  return rect
}

function findCardElement(doc: Document, cardId: string): Element | null {
  const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(cardId)
    : cardId.replace(/"/g, '\\"')
  return doc.querySelector(
    `[data-battlefield-card-id="${escaped}"], [data-hand-card-id="${escaped}"], [data-command-card-id="${escaped}"], [data-stack-item-id="${escaped}"]`,
  )
}

function findZoneAnchorRect(doc: Document, zone: CardZoneKind, seatId: number): DOMRect | null {
  if (zone === 'stack') {
    return getRectIfVisible(doc.querySelector('[data-testid="stack-panel"]:not([hidden])'))
      ?? getRectIfVisible(doc.querySelector('[data-testid="stack-toggle"]'))
  }
  const panel = doc.querySelector<HTMLElement>(`.player-panel[data-player-id="${seatId}"]`)
  const panelVisible = panel && !panel.hasAttribute('hidden') && !panel.classList.contains('is-hidden-seat')

  if (panelVisible) {
    if (zone === 'battlefield') {
      return getRectIfVisible(panel.querySelector(`[data-battlefield="${seatId}"]`))
    }
    if (zone === 'library') {
      return getRectIfVisible(panel.querySelector(`[data-library-zone="${seatId}"]`))
    }
    if (zone === 'graveyard') {
      return getRectIfVisible(panel.querySelector(`[data-public-zone-open="${seatId}"][data-public-zone="graveyard"]`))
    }
    if (zone === 'exile') {
      return getRectIfVisible(panel.querySelector(`[data-public-zone-open="${seatId}"][data-public-zone="exile"]`))
    }
    if (zone === 'phasedOut') {
      return getRectIfVisible(panel.querySelector(`[data-public-zone-open="${seatId}"][data-public-zone="phased-out"]`))
    }
    if (zone === 'command') {
      return getRectIfVisible(panel.querySelector(`[data-command-slot="commander-${seatId}"]`))
    }
    if (zone === 'hand') {
      if (panel.dataset.viewRole === 'self') {
        return getRectIfVisible(doc.querySelector('#player-hand-cards'))
          ?? getRectIfVisible(doc.querySelector('#player-hand-tray'))
      }
      return getRectIfVisible(doc.querySelector('[data-testid="opponent-hand-fan"]'))
    }
  }

  // Fallback for off-screen opponents: animate to/from their switcher tile in the top-right HUD.
  return getRectIfVisible(doc.querySelector(`[data-switcher-seat="${seatId}"]`))
}

export function createZoneAnimator(doc: Document = document) {
  let prevSnapshot = new Map<string, CardZoneEntry>()
  let prevSeats: SeatSnapshot[] = []
  let prevRects = new Map<string, DOMRect>()

  function captureBeforeRender(): void {
    prevRects = new Map()
    for (const [cardId, entry] of prevSnapshot) {
      let rect: DOMRect | null = null
      if (entry.zone === 'stack') {
        const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(cardId)
          : cardId.replace(/"/g, '\\"')
        rect = getRectIfVisible(doc.querySelector(`[data-stack-item-id="${escaped}"]`))
          ?? findZoneAnchorRect(doc, 'stack', entry.seatId)
      } else {
        rect = getRectIfVisible(findCardElement(doc, cardId))
          ?? findZoneAnchorRect(doc, entry.zone, entry.seatId)
      }
      if (rect) prevRects.set(cardId, rect)
    }
  }

  function spawnGhost(transition: ZoneTransition, fromRect: DOMRect, toRect: DOMRect, delayMs: number): void {
    const reducedMotion = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) return

    const dx = (toRect.left + toRect.width / 2) - (fromRect.left + fromRect.width / 2)
    const dy = (toRect.top + toRect.height / 2) - (fromRect.top + fromRect.height / 2)
    if (Math.hypot(dx, dy) < 18) return

    const ghost = doc.createElement('div')
    ghost.className = 'zone-flight-ghost'
    ghost.dataset.testid = 'zone-flight-ghost'
    ghost.dataset.fromZone = transition.fromZone
    ghost.dataset.toZone = transition.toZone
    ghost.setAttribute('aria-hidden', 'true')

    const startWidth = Math.max(54, Math.min(96, fromRect.width))
    const startHeight = Math.round(startWidth * 1.395)
    ghost.style.left = `${fromRect.left + fromRect.width / 2 - startWidth / 2}px`
    ghost.style.top = `${fromRect.top + fromRect.height / 2 - startHeight / 2}px`
    ghost.style.width = `${startWidth}px`
    ghost.style.height = `${startHeight}px`

    const img = doc.createElement('img')
    img.src = sanitizeCardImageUrl(transition.imageUrl)
    img.alt = ''
    ghost.append(img)
    doc.body.append(ghost)

    const endScale = Math.max(0.55, Math.min(1.08, toRect.width / startWidth))
    const duration = transition.toZone === 'stack' ? 320 : 380

    const cleanup = () => {
      ghost.remove()
    }

    if (typeof ghost.animate === 'function') {
      const animation = ghost.animate(
        [
          { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 0.96 },
          { transform: `translate3d(${dx * 0.5}px, ${dy * 0.5 - 16}px, 0) scale(${Math.max(1.04, endScale)})`, opacity: 1, offset: 0.5 },
          { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${endScale})`, opacity: 0.15 },
        ],
        {
          duration,
          delay: delayMs,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
        },
      )
      animation.addEventListener('finish', cleanup, { once: true })
      animation.addEventListener('cancel', cleanup, { once: true })
      setTimeout(cleanup, duration + delayMs + 180)
    } else {
      // Fallback for environments without Web Animations API (e.g. jsdom).
      setTimeout(cleanup, duration + delayMs)
    }
  }

  function animateAfterRender(seats: readonly SeatSnapshot[], stack: readonly RulesStackObject[]): ZoneTransition[] {
    const nextSnapshot = captureZoneSnapshot(seats, stack)
    const transitions = detectZoneTransitions(prevSnapshot, nextSnapshot, prevSeats, seats)

    transitions.forEach((transition, index) => {
      const fromRect = prevRects.get(transition.cardId)
        ?? findZoneAnchorRect(doc, transition.fromZone, transition.fromSeatId)
      const toRect = getRectIfVisible(findCardElement(doc, transition.cardId))
        ?? findZoneAnchorRect(doc, transition.toZone, transition.toSeatId)
      if (fromRect && toRect) {
        spawnGhost(transition, fromRect, toRect, index * 35)
      }
    })

    prevSnapshot = nextSnapshot
    prevSeats = seats.map((seat) => ({
      ...seat,
      battlefieldCards: [...seat.battlefieldCards],
      handCards: [...seat.handCards],
      graveyardCards: [...seat.graveyardCards],
      exileCards: [...seat.exileCards],
    }))
    return transitions
  }

  function reset(): void {
    prevSnapshot = new Map()
    prevSeats = []
    prevRects = new Map()
  }

  return {
    captureBeforeRender,
    animateAfterRender,
    reset,
  }
}
