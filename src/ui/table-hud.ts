import type { SeatSnapshot, TurnState } from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { TableStore } from '../state/table-store.ts'
import { players, sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import { resolveVisibleSeats, type SwitcherSeatViewModel } from './table-view-model.ts'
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
    isCompleted?: boolean
    isReadOnly?: boolean
    gameStarted?: boolean
    callbacks: PlayerSwitcherCallbacks
  },
): void {
  const {
    connected,
    hasOwnedSeat,
    isSpectator,
    isCompleted = false,
    isReadOnly = false,
    gameStarted = false,
    callbacks,
  } = options
  const canSwitchBottom = isSpectator || isCompleted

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

    const lifeHeader = document.createElement('div')
    lifeHeader.className = 'switcher-life-bar'

    const decBtn = document.createElement('button')
    decBtn.type = 'button'
    decBtn.className = 'switcher-life-step'
    decBtn.textContent = '−'
    decBtn.disabled = !connected || isReadOnly || !vm.isMine || vm.isEliminated
    decBtn.setAttribute('aria-label', `Decrease ${vm.displayName} life`)
    decBtn.dataset.testid = `life-dec-${vm.seatId}`
    decBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      if (isReadOnly) return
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
    incBtn.disabled = !connected || isReadOnly || !vm.isMine || vm.isEliminated
    incBtn.setAttribute('aria-label', `Increase ${vm.displayName} life`)
    incBtn.dataset.testid = `life-inc-${vm.seatId}`
    incBtn.addEventListener('click', (event) => {
      event.stopPropagation()
      if (isReadOnly) return
      callbacks.onAdjustLife(vm.seatId, 1)
    })

    lifeHeader.append(decBtn, lifeNum, incBtn)

    const avatarBtn = document.createElement('button')
    avatarBtn.type = 'button'
    avatarBtn.className = 'switcher-avatar-button'
    avatarBtn.dataset.testid = `switch-seat-${vm.seatId}`
    avatarBtn.setAttribute('aria-pressed', String(vm.isSelectedOpponent || vm.isBottomSeat))
    avatarBtn.setAttribute(
      'aria-label',
      vm.isMine && !isCompleted
        ? `${vm.displayName} (You) — ${vm.lifeTotal} life, ${vm.handCount} in hand, ${vm.deckCount} in library`
        : vm.isBottomSeat
          ? `Inspecting ${vm.displayName} — ${vm.lifeTotal} life, ${vm.handCount} in hand, ${vm.deckCount} in library`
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
      img.src = sanitizeCardImageUrl(vm.avatar.imageUrl)
      img.alt = vm.avatar.commanderName ?? vm.displayName
      img.draggable = false
      avatarBtn.append(img)
    } else {
      const crest = document.createElement('span')
      crest.className = 'switcher-avatar-initials'
      crest.textContent = vm.avatar.initials
      avatarBtn.append(crest)
    }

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
        if (canSwitchBottom) {
          callbacks.onSelectSpectatorBottom(vm.seatId)
        } else {
          callbacks.onSelectOpponent(vm.seatId)
        }
      } else {
        callbacks.onOpenSeatDetails(vm.seatId, tile)
      }
    })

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

    if (!vm.occupied && !isReadOnly) {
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
    } else if (vm.occupied && vm.isAi && hasOwnedSeat && !isReadOnly && callbacks.onRemoveAiSeat) {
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

export function renderOpponentHandFan(
  container: HTMLElement,
  opponentSeat: SeatSnapshot | undefined,
  options?: { revealHands?: boolean },
): void {
  const revealedCards = options?.revealHands && (opponentSeat?.handCards?.length ?? 0) > 0
    ? opponentSeat!.handCards
    : null
  const count = revealedCards ? revealedCards.length : (opponentSeat?.handCount ?? 0)
  container.dataset.handCount = String(count)
  container.hidden = !opponentSeat || count === 0

  if (!opponentSeat || count === 0) {
    container.replaceChildren()
    return
  }

  const visibleCount = Math.min(count, 10)
  const mid = (visibleCount - 1) / 2
  const fragment = document.createDocumentFragment()

  for (let i = 0; i < visibleCount; i++) {
    const offset = i - mid
    const angle = offset * 4.2
    const lift = Math.abs(offset) * Math.abs(offset) * 0.9
    const card = document.createElement('span')
    const revealed = revealedCards?.[i]
    card.className = revealed ? 'opponent-hand-card-back is-revealed' : 'opponent-hand-card-back'
    card.style.setProperty('--fan-angle', `${angle.toFixed(1)}deg`)
    card.style.setProperty('--fan-lift', `${lift.toFixed(1)}px`)
    const img = document.createElement('img')
    img.src = revealed
      ? sanitizeCardImageUrl(revealed.isTransformed && revealed.backImageUrl ? revealed.backImageUrl : revealed.imageUrl)
      : '/card-back.webp'
    img.alt = revealed ? revealed.name : ''
    if (revealed) img.title = revealed.name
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

export function resolveDisplayedHandSeat(
  store: TableStore,
  seats: readonly SeatSnapshot[] = store.getSeats(),
): SeatSnapshot | undefined {
  const isCompleted = store.isTableCompleted()
  const mine = store.ownedSeat()
  if (!isCompleted && mine) return mine
  if (!isCompleted && !mine) {
    const preferredId = store.getSpectatorBottomSeatId()
    if (preferredId !== null) {
      const target = seats.find((s) => s.id === preferredId)
      if (target && target.handCards.length > 0) return target
    }
    return undefined
  }
  const resolved = resolveVisibleSeats(
    seats,
    players,
    store.getTurnState(),
    store.getSelectedOpponentSeatId(),
    store.getSpectatorBottomSeatId(),
    true,
  )
  return seats.find((s) => s.id === resolved.bottomSeatId)
}

export type TwoPlayerFocusViewDeps = {
  socket: TableSocket
  store: TableStore
  opponentHandFan: HTMLElement
  playerSwitcher: HTMLElement
  toolsDrawer: HTMLElement
  setToolsDrawerOpen: (open: boolean) => void
  claimOrLeaveSeat: (seatId: number) => void
  openAiSeatDialog: (seatId?: number) => Promise<void>
  removeAiSeat: (seatId: number) => void
  adjustSeatLife: (seatId: number, delta: number) => void
  onRenderHand?: (seat: SeatSnapshot | undefined) => void
}

export function createTwoPlayerFocusController(deps: TwoPlayerFocusViewDeps) {
  const {
    socket,
    store,
    opponentHandFan,
    playerSwitcher,
    toolsDrawer,
    setToolsDrawerOpen,
    claimOrLeaveSeat,
    openAiSeatDialog,
    removeAiSeat,
    adjustSeatLife,
    onRenderHand,
  } = deps

  function applyTwoPlayerFocusView(): void {
    const tableSeats = store.getSeats()
    if (tableSeats.length === 0) return
    const turnState = store.getTurnState()
    const isCompleted = store.isTableCompleted()
    const isReadOnly = store.isTableReadOnly()
    const resolved = resolveVisibleSeats(
      tableSeats,
      players,
      turnState,
      store.getSelectedOpponentSeatId(),
      store.getSpectatorBottomSeatId(),
      isCompleted,
    )
    store.setSelectedOpponentSeatId(resolved.topSeatId)

    for (const seat of tableSeats) {
      const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)
      if (!panel) continue
      const role = seat.id === resolved.bottomSeatId
        ? 'self'
        : seat.id === resolved.topSeatId
          ? 'opponent'
          : 'hidden'
      panel.dataset.viewRole = role
      panel.hidden = role === 'hidden'
      panel.classList.toggle('is-hidden-seat', role === 'hidden')
      panel.classList.toggle('is-view-self', role === 'self')
      panel.classList.toggle('is-view-opponent', role === 'opponent')
    }

    const opponentSeat = tableSeats.find((seat) => seat.id === resolved.topSeatId)
    renderOpponentHandFan(opponentHandFan, opponentSeat, { revealHands: isCompleted })
    renderPlayerSwitcher(playerSwitcher, resolved.switcherSeats, {
      connected: socket.connected,
      hasOwnedSeat: Boolean(store.ownedSeat()),
      isSpectator: resolved.isSpectator,
      isCompleted,
      isReadOnly,
      gameStarted: (turnState.gameStarted === true || (turnState.rulesEnabled === true && turnState.turnNumber > 0))
        && turnState.gameOver !== true,
      callbacks: {
        onSelectOpponent: (seatId) => {
          store.setSelectedOpponentSeatId(seatId)
          applyTwoPlayerFocusView()
        },
        onSelectSpectatorBottom: (seatId) => {
          const prevBottom = resolved.bottomSeatId
          if (prevBottom !== seatId) {
            store.setSelectedOpponentSeatId(prevBottom)
          }
          store.setSpectatorBottomSeatId(seatId)
          applyTwoPlayerFocusView()
          onRenderHand?.(resolveDisplayedHandSeat(store, tableSeats))
        },
        onClaimOrLeaveSeat: claimOrLeaveSeat,
        onAddAiSeat: isReadOnly ? undefined : (seatId) => { void openAiSeatDialog(seatId) },
        onRemoveAiSeat: isReadOnly ? undefined : removeAiSeat,
        onAdjustLife: adjustSeatLife,
        onOpenSeatDetails: () => setToolsDrawerOpen(Boolean(toolsDrawer.hidden)),
      },
    })
  }

  return { applyTwoPlayerFocusView }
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
