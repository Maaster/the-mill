import type { SeatSnapshot, TurnState } from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { TableStore } from '../state/table-store.ts'
import { players, sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import { formatAiDifficultyShort, resolveVisibleSeats, type SwitcherSeatViewModel } from './table-view-model.ts'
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
    if (vm.isSelectedOpponent) tile.dataset.viewing = 'true'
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
    const titleBase = vm.isAi && vm.aiDifficulty
      ? `${vm.displayName} (${vm.aiBadgeLabel})`
      : vm.displayName
    avatarBtn.title = vm.avatar.commanderName
      ? `${titleBase} · ${vm.avatar.commanderName}`
      : titleBase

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
    if (vm.isAi) {
      tag.classList.add('is-ai')
      tag.title = vm.aiBadgeLabel || 'AI'
      if (vm.aiDifficulty) tag.dataset.aiDifficulty = vm.aiDifficulty
    }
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

    const shortAiDifficulty = formatAiDifficultyShort(vm.aiDifficulty)
    if (vm.isAi && shortAiDifficulty) {
      const diffBadge = document.createElement('span')
      diffBadge.className = 'switcher-mini-counter is-ai-difficulty'
      diffBadge.dataset.testid = `ai-difficulty-badge-${vm.seatId}`
      diffBadge.dataset.aiDifficulty = vm.aiDifficulty!
      diffBadge.title = vm.aiBadgeLabel
      diffBadge.textContent = shortAiDifficulty
      stats.append(diffBadge)
    }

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

  let lastActiveSeatId: number | null = null

  function playTurnChime(): void {
    try {
      const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return
      const ctx = new AudioCtx()
      const now = ctx.currentTime
      const masterGain = ctx.createGain()
      masterGain.gain.setValueAtTime(0.22, now)
      masterGain.connect(ctx.destination)

      // Lush procedural stereo hall reverb (2.4s exponential decay impulse response)
      const reverbDuration = 2.4
      const impulseLength = Math.floor(ctx.sampleRate * reverbDuration)
      const impulse = ctx.createBuffer(2, impulseLength, ctx.sampleRate)
      for (let ch = 0; ch < 2; ch += 1) {
        const data = impulse.getChannelData(ch)
        for (let i = 0; i < impulseLength; i += 1) {
          const decay = Math.pow(1 - i / impulseLength, 2.6)
          data[i] = (Math.random() * 2 - 1) * decay
        }
      }
      const convolver = ctx.createConvolver()
      convolver.buffer = impulse

      const reverbFilter = ctx.createBiquadFilter()
      reverbFilter.type = 'lowpass'
      reverbFilter.frequency.setValueAtTime(4200, now)

      const dryGain = ctx.createGain()
      dryGain.gain.setValueAtTime(0.55, now)
      const wetGain = ctx.createGain()
      wetGain.gain.setValueAtTime(1.0, now)

      const bus = ctx.createGain()
      bus.connect(dryGain)
      dryGain.connect(masterGain)
      bus.connect(reverbFilter)
      reverbFilter.connect(convolver)
      convolver.connect(wetGain)
      wetGain.connect(masterGain)

      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(3000, now)
      filter.frequency.exponentialRampToValueAtTime(8000, now + 0.56)
      filter.connect(bus)

      // Soft crystalline arpeggio (C4 -> G4 -> C5 -> E5 -> G5 -> B5 -> C6)
      const notes = [261.63, 392.0, 523.25, 659.25, 783.99, 987.77, 1046.5]
      const step = 0.065
      notes.forEach((freq, idx) => {
        const start = now + idx * step
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(freq, start)
        gain.gain.setValueAtTime(0, start)
        gain.gain.linearRampToValueAtTime(0.45, start + 0.01)
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42)
        osc.connect(gain)
        gain.connect(filter)
        osc.start(start)
        osc.stop(start + 0.46)
      })

      // Lingering warm C major chord tail
      const chordStart = now + notes.length * step
      const chordFreqs = [523.25, 659.25, 783.99, 1046.5]
      chordFreqs.forEach((freq) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, chordStart)
        gain.gain.setValueAtTime(0, chordStart)
        gain.gain.linearRampToValueAtTime(0.2, chordStart + 0.025)
        gain.gain.exponentialRampToValueAtTime(0.0001, chordStart + 1.35)
        osc.connect(gain)
        gain.connect(bus)
        osc.start(chordStart)
        osc.stop(chordStart + 1.4)
      })

      // Keep context open long enough for the reverb tail to ring out cleanly
      window.setTimeout(() => { void ctx.close().catch(() => {}) }, 4200)
    } catch {
      // Audio playback may be blocked by browser policy or unavailable in tests.
    }
  }

  function applyTwoPlayerFocusView(): void {
    const tableSeats = store.getSeats()
    if (tableSeats.length === 0) return
    const turnState = store.getTurnState()
    const isCompleted = store.isTableCompleted()
    const isReadOnly = store.isTableReadOnly()
    const mine = store.ownedSeat()
    const activeSeatId = typeof turnState.activeSeatId === 'number' ? turnState.activeSeatId : null

    if (activeSeatId !== null && activeSeatId !== lastActiveSeatId) {
      const hadPreviousTurn = lastActiveSeatId !== null
      lastActiveSeatId = activeSeatId
      if (turnState.gameStarted === true && turnState.gameOver !== true) {
        if (mine && activeSeatId === mine.id && hadPreviousTurn) {
          playTurnChime()
        } else if (activeSeatId !== (mine?.id ?? store.getSpectatorBottomSeatId())) {
          const activeSeat = tableSeats.find((s) => s.id === activeSeatId && s.occupied)
          if (activeSeat) store.setSelectedOpponentSeatId(activeSeatId)
        }
      }
    }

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
      gameStarted: turnState.gameStarted === true && turnState.gameOver !== true,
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

  function cycleOpponentSeat(delta: -1 | 1): void {
    const tableSeats = store.getSeats()
    if (tableSeats.length === 0) return
    const turnState = store.getTurnState()
    const isCompleted = store.isTableCompleted()
    const resolved = resolveVisibleSeats(
      tableSeats,
      players,
      turnState,
      store.getSelectedOpponentSeatId(),
      store.getSpectatorBottomSeatId(),
      isCompleted,
    )
    const opponents = tableSeats.filter((s) => s.occupied && s.id !== resolved.bottomSeatId)
    if (opponents.length <= 1) return
    const currentIndex = opponents.findIndex((s) => s.id === resolved.topSeatId)
    const nextIndex = ((currentIndex < 0 ? 0 : currentIndex) + delta + opponents.length) % opponents.length
    store.setSelectedOpponentSeatId(opponents[nextIndex].id)
    applyTwoPlayerFocusView()
  }

  return { applyTwoPlayerFocusView, cycleOpponentSeat }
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
