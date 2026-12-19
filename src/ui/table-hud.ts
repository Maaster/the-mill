import type { SeatSnapshot, TurnState } from '../models.ts'
import type { SwitcherSeatViewModel } from './table-view-model.ts'
import { getRingStatus, type RingStatus } from '../../shared/ring-status.ts'

export { getRingStatus, type RingStatus }

type PlayerSwitcherCallbacks = {
  onSelectOpponent: (seatId: number) => void
  onSelectSpectatorBottom: (seatId: number) => void
  onClaimOrLeaveSeat: (seatId: number) => void
  onAddAiSeat?: (seatId: number) => void
  onRemoveAiSeat?: (seatId: number) => void
  onAdjustLife: (seatId: number, delta: number) => void
  onOpenSeatDetails: (seatId: number, anchor: HTMLElement) => void
}

export function renderPlayerSwitcher(
  container: HTMLElement,
  switcherSeats: readonly SwitcherSeatViewModel[],
  options: {
    connected: boolean
    hasOwnedSeat: boolean
    isSpectator: boolean
    gameStarted?: boolean
    callbacks: PlayerSwitcherCallbacks
  },
): void {
  const { connected, hasOwnedSeat, isSpectator, gameStarted = false, callbacks } = options

  const tiles = switcherSeats.map((vm) => {
    const tile = document.createElement('div')
    tile.className = 'player-switcher-tile'
    tile.dataset.switcherSeat = String(vm.seatId)
    tile.dataset.testid = `player-tile-${vm.seatId}`
    tile.style.setProperty('--seat-color', `var(--${vm.color})`)
    tile.classList.toggle('is-occupied', vm.occupied)
    tile.classList.toggle('is-ai', vm.isAi)
    tile.classList.toggle('is-mine', vm.isMine)
    tile.classList.toggle('is-bottom', vm.isBottomSeat)
    tile.classList.toggle('is-selected-opponent', vm.isSelectedOpponent)
    tile.classList.toggle('is-active-turn', vm.isActiveTurn)
    tile.classList.toggle('has-priority', vm.hasPriority)
    tile.classList.toggle('is-eliminated', vm.isEliminated)

    // Life bar at top of tile (matches reference screenshot!)
    const lifeHeader = document.createElement('div')
    lifeHeader.className = 'switcher-life-bar'

    const decBtn = document.createElement('button')
    decBtn.type = 'button'
    decBtn.className = 'switcher-life-step'
    decBtn.textContent = '−'
    decBtn.disabled = !connected || !vm.isMine || vm.isEliminated
    decBtn.setAttribute('aria-label', `Decrease ${vm.displayName} life`)
    decBtn.dataset.testid = `life-dec-${vm.seatId}`
    decBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      callbacks.onAdjustLife(vm.seatId, -1)
    })

    const lifeNum = document.createElement('span')
    lifeNum.className = 'switcher-life-value'
    lifeNum.dataset.testid = `life-value-${vm.seatId}`
    lifeNum.textContent = String(vm.lifeTotal)

    const incBtn = document.createElement('button')
    incBtn.type = 'button'
    incBtn.className = 'switcher-life-step'
    incBtn.textContent = '+'
    incBtn.disabled = !connected || !vm.isMine || vm.isEliminated
    incBtn.setAttribute('aria-label', `Increase ${vm.displayName} life`)
    incBtn.dataset.testid = `life-inc-${vm.seatId}`
    incBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      callbacks.onAdjustLife(vm.seatId, 1)
    })

    lifeHeader.append(decBtn, lifeNum, incBtn)

    // Main avatar button: clicking an opponent switches the top play area to them.
    const avatarBtn = document.createElement('button')
    avatarBtn.type = 'button'
    avatarBtn.className = 'switcher-avatar-button'
    avatarBtn.dataset.testid = `switch-seat-${vm.seatId}`
    avatarBtn.setAttribute('aria-pressed', String(vm.isSelectedOpponent || vm.isBottomSeat))
    avatarBtn.setAttribute(
      'aria-label',
      vm.isMine
        ? `${vm.displayName} (You) — ${vm.lifeTotal} life, ${vm.handCount} in hand, ${vm.deckCount} in library`
        : vm.isSelectedOpponent
          ? `Viewing ${vm.displayName} — ${vm.lifeTotal} life, ${vm.handCount} in hand, ${vm.deckCount} in library`
          : `View ${vm.displayName} — ${vm.lifeTotal} life, ${vm.handCount} in hand, ${vm.deckCount} in library`,
    )
    avatarBtn.title = vm.avatar.commanderName
      ? `${vm.displayName} · ${vm.avatar.commanderName}`
      : vm.displayName

    if (vm.avatar.imageUrl) {
      const img = document.createElement('img')
      img.className = 'switcher-avatar-img'
      img.src = vm.avatar.imageUrl
      img.alt = vm.avatar.commanderName ?? vm.displayName
      img.draggable = false
      avatarBtn.append(img)
    } else {
      const crest = document.createElement('span')
      crest.className = 'switcher-avatar-initials'
      crest.textContent = vm.avatar.initials
      avatarBtn.append(crest)
    }

    // Small seat tag overlay in top-left of avatar (like "AI" / "YOU" / player name)
    const tag = document.createElement('span')
    tag.className = 'switcher-seat-tag'
    if (vm.isAi) tag.classList.add('is-ai')
    tag.textContent = vm.isMine
      ? (vm.hasCustomName ? vm.displayName.slice(0, 10) : 'YOU')
      : vm.isAi
        ? 'AI'
        : vm.displayName.slice(0, 10)
    avatarBtn.append(tag)

    if (vm.isActiveTurn) {
      const turnDot = document.createElement('span')
      turnDot.className = 'switcher-turn-dot'
      turnDot.title = 'Active turn'
      turnDot.setAttribute('aria-hidden', 'true')
      avatarBtn.append(turnDot)
    }

    if (vm.isEliminated) {
      const elim = document.createElement('span')
      elim.className = 'switcher-eliminated-badge'
      elim.textContent = 'OUT'
      avatarBtn.append(elim)
    }

    avatarBtn.addEventListener('click', () => {
      if (!vm.isBottomSeat) {
        callbacks.onSelectOpponent(vm.seatId)
      } else if (isSpectator) {
        callbacks.onSelectSpectatorBottom(vm.seatId)
      } else {
        callbacks.onOpenSeatDetails(vm.seatId, tile)
      }
    })

    // Bottom stats bar: hand count + deck count + secondary counter indicators
    const stats = document.createElement('div')
    stats.className = 'switcher-stats-bar'

    const handStat = document.createElement('span')
    handStat.className = 'switcher-stat'
    handStat.title = `${vm.handCount} cards in hand`
    const handIcon = document.createElement('span')
    handIcon.className = 'switcher-stat-icon'
    handIcon.setAttribute('aria-hidden', 'true')
    handIcon.textContent = '▤'
    const handValue = document.createElement('span')
    handValue.textContent = String(vm.handCount)
    handStat.append(handIcon, handValue)

    const deckStat = document.createElement('span')
    deckStat.className = 'switcher-stat'
    deckStat.title = `${vm.deckCount} cards in library`
    const deckIcon = document.createElement('span')
    deckIcon.className = 'switcher-stat-icon'
    deckIcon.setAttribute('aria-hidden', 'true')
    deckIcon.textContent = '▮'
    const deckValue = document.createElement('span')
    deckValue.textContent = String(vm.deckCount)
    deckStat.append(deckIcon, deckValue)

    stats.append(handStat, deckStat)

    if (vm.poisonCounters > 0) {
      const poison = document.createElement('span')
      poison.className = 'switcher-mini-counter is-poison'
      poison.title = `${vm.poisonCounters} poison counters`
      poison.textContent = `☠${vm.poisonCounters}`
      stats.append(poison)
    }
    if (vm.energyCounters > 0) {
      const energy = document.createElement('span')
      energy.className = 'switcher-mini-counter is-energy'
      energy.title = `${vm.energyCounters} energy`
      energy.textContent = `⚡${vm.energyCounters}`
      stats.append(energy)
    }

    tile.append(lifeHeader, avatarBtn, stats)

    // Quick seat claim / Add AI / Remove AI buttons in tile footer
    if (!vm.occupied) {
      if (!hasOwnedSeat && !gameStarted) {
        const joinBtn = document.createElement('button')
        joinBtn.type = 'button'
        joinBtn.className = 'switcher-seat-join'
        joinBtn.textContent = 'Take seat'
        joinBtn.disabled = !connected
        joinBtn.dataset.testid = `take-seat-${vm.seatId}`
        joinBtn.addEventListener('click', (event) => {
          event.stopPropagation()
          callbacks.onClaimOrLeaveSeat(vm.seatId)
        })
        tile.append(joinBtn)
      } else if (hasOwnedSeat && !gameStarted && callbacks.onAddAiSeat) {
        const addAiBtn = document.createElement('button')
        addAiBtn.type = 'button'
        addAiBtn.className = 'switcher-seat-join switcher-seat-ai'
        addAiBtn.textContent = '+ AI'
        addAiBtn.title = `Add AI opponent to Seat ${vm.seatId}`
        addAiBtn.disabled = !connected
        addAiBtn.dataset.testid = `add-ai-seat-${vm.seatId}`
        addAiBtn.addEventListener('click', (event) => {
          event.stopPropagation()
          callbacks.onAddAiSeat?.(vm.seatId)
        })
        tile.append(addAiBtn)
      }
    } else if (vm.isAi && hasOwnedSeat && callbacks.onRemoveAiSeat) {
      const removeAiBtn = document.createElement('button')
      removeAiBtn.type = 'button'
      removeAiBtn.className = 'switcher-seat-join switcher-seat-ai-remove'
      removeAiBtn.textContent = '× AI'
      removeAiBtn.title = `Remove AI opponent from Seat ${vm.seatId}`
      removeAiBtn.disabled = !connected
      removeAiBtn.dataset.testid = `remove-ai-seat-${vm.seatId}`
      removeAiBtn.addEventListener('click', (event) => {
        event.stopPropagation()
        callbacks.onRemoveAiSeat?.(vm.seatId)
      })
      tile.append(removeAiBtn)
    }

    return tile
  })

  container.replaceChildren(...tiles)
}

export function renderOpponentHandFan(container: HTMLElement, opponentSeat: SeatSnapshot | undefined): void {
  const count = opponentSeat?.handCount ?? 0
  container.dataset.handCount = String(count)
  container.hidden = !opponentSeat || count === 0

  if (!opponentSeat || count === 0) {
    container.replaceChildren()
    return
  }

  const visibleBacks = Math.min(count, 10)
  const mid = (visibleBacks - 1) / 2
  const fragment = document.createDocumentFragment()

  for (let i = 0; i < visibleBacks; i++) {
    const offset = i - mid
    const angle = offset * 4.2
    const lift = Math.abs(offset) * Math.abs(offset) * 0.9
    const card = document.createElement('span')
    card.className = 'opponent-hand-card-back'
    card.style.setProperty('--fan-angle', `${angle.toFixed(1)}deg`)
    card.style.setProperty('--fan-lift', `${lift.toFixed(1)}px`)
    const img = document.createElement('img')
    img.src = '/card-back.webp'
    img.alt = ''
    img.draggable = false
    card.append(img)
    fragment.append(card)
  }

  const badge = document.createElement('span')
  badge.className = 'opponent-hand-count-badge'
  badge.textContent = String(count)
  badge.title = `${count} ${count === 1 ? 'card' : 'cards'} in opponent's hand`
  fragment.append(badge)

  container.replaceChildren(fragment)
}

// RG1: Update each seat's Ring emblem badge (`[data-ring-status]`).
export function renderRingStatus(seats: Array<Pick<SeatSnapshot, 'id' | 'battlefieldCards'>>, turnState: TurnState): void {
  for (const seat of seats) {
    const badge = document.querySelector<HTMLElement>(`[data-ring-status="${seat.id}"]`)
    if (!badge) continue
    const status = getRingStatus(seat, turnState)
    badge.hidden = status === null
    badge.textContent = status?.text ?? ''
    badge.title = status?.label ?? ''
    badge.setAttribute('aria-label', status?.label ?? 'No Ring emblem')
  }
}
