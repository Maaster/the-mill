import type { AiDifficulty } from '../../shared/types/game-state.ts'
import type { PlayerProfileSummary, ServerResponse } from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import {
  AUTO_PASS_STORAGE_KEY,
  clearSeatResumeToken,
  PLAYER_NAME_STORAGE_KEY,
  saveSeatResumeToken,
  type TableStore,
} from '../state/table-store.ts'

export type SeatAndAiDialogsDeps = {
  socket: TableSocket
  store: TableStore
  tableNotice: HTMLOutputElement
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  setToolsDrawerOpen: (open: boolean) => void
}

type AiDeckSummary = {
  id: string
  source: 'pool' | 'saved'
  deckName: string
  commanderName: string | null
  cardCount: number
  commanderReady: boolean
}

export function createSeatAndAiDialogs(deps: SeatAndAiDialogsDeps) {
  const { socket, store, tableNotice, showTableNotice, setToolsDrawerOpen } = deps

  const seatNameDialog = document.querySelector<HTMLDialogElement>('#seat-name-dialog')!
  const seatNameForm = document.querySelector<HTMLFormElement>('#seat-name-form')!
  const seatNameEyebrow = document.querySelector<HTMLElement>('#seat-name-eyebrow')!
  const seatNameTitle = document.querySelector<HTMLHeadingElement>('#seat-name-title')!
  const seatNameInput = document.querySelector<HTMLInputElement>('#seat-name-input')!
  const seatNameSuggestionsWrap = document.querySelector<HTMLElement>('#seat-name-suggestions-wrap')!
  const seatNameSuggestions = document.querySelector<HTMLDivElement>('#seat-name-suggestions')!
  const seatNameStatus = document.querySelector<HTMLOutputElement>('#seat-name-status')!
  const seatNameSubmit = document.querySelector<HTMLButtonElement>('#seat-name-submit')!
  const seatNameClose = document.querySelector<HTMLButtonElement>('#seat-name-close')!
  const seatNameCancel = document.querySelector<HTMLButtonElement>('#seat-name-cancel')!
  let pendingSeatNameAction: { seatId: number; mode: 'claim' | 'rename' } | null = null
  let seatSuggestionsRequestId = 0

  function closeSeatNameDialog(): void {
    pendingSeatNameAction = null
    seatSuggestionsRequestId += 1
    if (seatNameDialog.open) seatNameDialog.close()
  }

  seatNameClose.addEventListener('click', closeSeatNameDialog)
  seatNameCancel.addEventListener('click', closeSeatNameDialog)

  async function loadSeatNameSuggestions(): Promise<void> {
    const requestId = ++seatSuggestionsRequestId
    seatNameSuggestions.replaceChildren()
    seatNameSuggestionsWrap.hidden = true
    try {
      const res = await fetch('/api/players')
      if (!res.ok || requestId !== seatSuggestionsRequestId || !seatNameDialog.open) return
      const data = await res.json() as { players?: PlayerProfileSummary[] }
      if (requestId !== seatSuggestionsRequestId || !seatNameDialog.open) return
      const list = Array.isArray(data.players) ? data.players : []
      if (list.length === 0) return
      const chips = list.slice(0, 12).map((player) => {
        const chip = document.createElement('button')
        chip.type = 'button'
        chip.className = 'seat-name-chip'
        chip.dataset.testid = `player-suggestion-${player.name}`
        const nameSpan = document.createElement('span')
        nameSpan.textContent = player.name
        chip.append(nameSpan)
        if (player.stats.gamesPlayed > 0) {
          const statSpan = document.createElement('span')
          statSpan.className = 'seat-name-chip-stat'
          statSpan.textContent = `${player.stats.gamesWon}/${player.stats.gamesPlayed}W`
          chip.append(statSpan)
        }
        chip.addEventListener('click', () => {
          seatNameInput.value = player.name
          seatNameInput.focus()
        })
        return chip
      })
      seatNameSuggestions.replaceChildren(...chips)
      seatNameSuggestionsWrap.hidden = false
    } catch {
      // Ignore network hiccups; player can still type a name freely.
    }
  }

  function openSeatNameDialog(seatId: number, mode: 'claim' | 'rename'): void {
    if (!socket.connected || store.isTableReadOnly()) return
    pendingSeatNameAction = { seatId, mode }
    const seat = store.getSeats().find((item) => item.id === seatId)
    seatNameEyebrow.textContent = mode === 'rename' ? 'RENAME PLAYER' : 'PLAYER NAME'
    seatNameTitle.textContent = mode === 'rename' ? `Rename Seat ${seatId}` : `Take Seat ${seatId}`
    seatNameSubmit.textContent = mode === 'rename' ? 'Save name' : 'Take seat'
    seatNameStatus.textContent = ''
    if (mode === 'rename') {
      const existing = seat?.playerName && seat.playerName !== `Player ${seatId}` ? seat.playerName : ''
      seatNameInput.value = existing
    } else {
      seatNameInput.value = localStorage.getItem(PLAYER_NAME_STORAGE_KEY) ?? ''
    }
    if (!seatNameDialog.open) seatNameDialog.showModal()
    seatNameInput.focus()
    seatNameInput.select()
    void loadSeatNameSuggestions()
  }

  seatNameForm.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!pendingSeatNameAction || !socket.connected) return
    const { seatId, mode } = pendingSeatNameAction
    const cleanName = seatNameInput.value.trim().replace(/\s+/g, ' ').slice(0, 40)
    seatNameSubmit.disabled = true
    seatNameStatus.textContent = mode === 'rename' ? 'Saving name…' : 'Joining seat…'

    if (cleanName) {
      localStorage.setItem(PLAYER_NAME_STORAGE_KEY, cleanName)
    }

    if (mode === 'rename') {
      socket.timeout(5000).emit(
        'set-player-name',
        { playerName: cleanName },
        (error: Error | null, response: ServerResponse) => {
          seatNameSubmit.disabled = false
          if (error) {
            seatNameStatus.textContent = 'The table server did not respond.'
            return
          }
          if (!response.ok) {
            seatNameStatus.textContent = response.error ?? 'Unable to update player name.'
            return
          }
          closeSeatNameDialog()
          showTableNotice(cleanName ? `Playing as ${cleanName}.` : 'Reset to default seat name.', 'success')
        },
      )
      return
    }

    const storedAutoPass = localStorage.getItem(AUTO_PASS_STORAGE_KEY)
    const claimPayload: { seatId: number; playerName?: string; autoPassEnabled?: boolean } = {
      seatId,
      ...(cleanName ? { playerName: cleanName } : {}),
      ...(storedAutoPass === '1' ? { autoPassEnabled: true } : storedAutoPass === '0' ? { autoPassEnabled: false } : {}),
    }

    socket.timeout(5000).emit('claim-seat', claimPayload, (error: Error | null, response: ServerResponse) => {
      seatNameSubmit.disabled = false
      if (error) {
        seatNameStatus.textContent = 'The table server did not respond.'
        return
      }
      if (!response.ok) {
        seatNameStatus.textContent = response.error ?? 'Unable to claim that seat.'
        return
      }
      tableNotice.textContent = ''
      if (response.resumeToken) saveSeatResumeToken(store.getTableId(), response.resumeToken)
      closeSeatNameDialog()
    })
  })

  function claimOrLeaveSeat(seatId: number): void {
    const seat = store.getSeats().find((item) => item.id === seatId)
    if (!seat || !socket.connected || store.isTableReadOnly()) return
    if (seat.isMine) {
      socket.emit('leave-seat', (response: ServerResponse) => {
        if (!response.ok) showTableNotice(response.error ?? 'That seat action failed.')
        else {
          tableNotice.textContent = ''
          clearSeatResumeToken(store.getTableId())
        }
      })
      return
    }
    openSeatNameDialog(seatId, 'claim')
  }

  const openAddAiButton = document.querySelector<HTMLButtonElement>('#open-add-ai')
  const aiSeatDialog = document.querySelector<HTMLDialogElement>('#ai-seat-dialog')
  const aiSeatForm = document.querySelector<HTMLFormElement>('#ai-seat-form')
  const aiSeatSelect = document.querySelector<HTMLSelectElement>('#ai-seat-select')
  const aiDeckSelect = document.querySelector<HTMLSelectElement>('#ai-deck-select')
  const aiDifficultySelect = document.querySelector<HTMLSelectElement>('#ai-difficulty-select')
  const aiSeatNameInput = document.querySelector<HTMLInputElement>('#ai-seat-name')
  const aiSeatStatus = document.querySelector<HTMLOutputElement>('#ai-seat-status')
  const aiSeatSubmit = document.querySelector<HTMLButtonElement>('#ai-seat-submit')
  const aiSeatClose = document.querySelector<HTMLButtonElement>('#ai-seat-close')
  const aiSeatCancel = document.querySelector<HTMLButtonElement>('#ai-seat-cancel')

  let aiDecksRequestId = 0

  function closeAiSeatDialog(): void {
    aiDecksRequestId += 1
    if (aiSeatDialog?.open) aiSeatDialog.close()
  }

  aiSeatClose?.addEventListener('click', closeAiSeatDialog)
  aiSeatCancel?.addEventListener('click', closeAiSeatDialog)

  async function openAiSeatDialog(preferredSeatId?: number): Promise<void> {
    if (!aiSeatDialog || !aiSeatSelect || !aiDeckSelect || !aiSeatStatus || !aiSeatSubmit || store.isTableReadOnly()) return
    const turnState = store.getTurnState()
    if (turnState.gameStarted) {
      showTableNotice('Add AI opponents before starting the game.')
      return
    }
    const openSeats = store.getSeats().filter((s) => !s.occupied)
    if (openSeats.length === 0) {
      showTableNotice('All four seats are already occupied.')
      return
    }
    aiSeatSelect.innerHTML = ''
    for (const seat of openSeats) {
      const opt = document.createElement('option')
      opt.value = String(seat.id)
      opt.textContent = `Seat ${seat.id}`
      aiSeatSelect.append(opt)
    }
    if (preferredSeatId && openSeats.some((s) => s.id === preferredSeatId)) {
      aiSeatSelect.value = String(preferredSeatId)
    }
    if (aiDifficultySelect) aiDifficultySelect.value = 'medium'
    if (aiSeatNameInput) aiSeatNameInput.value = ''
    aiSeatStatus.textContent = 'Loading available decks…'
    aiSeatSubmit.disabled = true

    aiDeckSelect.innerHTML = ''
    const randomOpt = document.createElement('option')
    randomOpt.value = 'random'
    randomOpt.textContent = 'Random Commander deck'
    aiDeckSelect.append(randomOpt)

    const requestId = ++aiDecksRequestId
    if (!aiSeatDialog.open) aiSeatDialog.showModal()

    try {
      const res = await fetch('/api/ai-decks', { headers: { Accept: 'application/json' } })
      if (!res.ok) throw new Error('Could not load AI deck list.')
      const data = await res.json() as { decks?: AiDeckSummary[] }
      if (requestId !== aiDecksRequestId || !aiSeatDialog.open) return
      const decks = (data.decks ?? []).filter((d) => d.commanderReady)
      for (const deck of decks) {
        const opt = document.createElement('option')
        opt.value = deck.id
        const sourceTag = deck.source === 'pool' ? 'AI Pool' : 'Saved'
        const cmdLabel = deck.commanderName ? ` — ${deck.commanderName}` : ''
        opt.textContent = `[${sourceTag}] ${deck.deckName}${cmdLabel}`
        aiDeckSelect.append(opt)
      }
      aiSeatStatus.textContent = decks.length > 0
        ? `${decks.length} Commander-ready deck(s) available.`
        : 'No Commander-ready decks found in data/ai-decks/ or Saved Decks.'
      aiSeatSubmit.disabled = decks.length === 0
    } catch {
      if (requestId !== aiDecksRequestId || !aiSeatDialog.open) return
      aiSeatStatus.textContent = 'Could not load AI deck list.'
      aiSeatSubmit.disabled = true
    }
  }

  function removeAiSeat(seatId: number): void {
    if (!socket.connected || store.isTableReadOnly()) return
    socket.timeout(5000).emit('remove-ai-seat', { seatId }, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Could not remove AI opponent.')
      else showTableNotice(`Removed AI opponent from Seat ${seatId}.`, 'success')
    })
  }

  openAddAiButton?.addEventListener('click', () => {
    setToolsDrawerOpen(false)
    void openAiSeatDialog()
  })

  aiSeatForm?.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!aiSeatSelect || !aiDeckSelect || !aiSeatStatus || !aiSeatSubmit || !socket.connected) return
    const seatId = Number(aiSeatSelect.value)
    const rawDeck = aiDeckSelect.value
    const deckSource = rawDeck === 'random'
      ? 'random'
      : rawDeck.startsWith('saved:')
        ? 'saved'
        : 'pool'
    const deckId = rawDeck === 'random' ? null : rawDeck
    const aiName = aiSeatNameInput?.value.trim() || null
    const rawDifficulty = aiDifficultySelect?.value
    const difficulty: AiDifficulty = rawDifficulty === 'easy' || rawDifficulty === 'hard'
      ? rawDifficulty
      : 'medium'

    aiSeatSubmit.disabled = true
    aiSeatStatus.textContent = 'Joining seat and loading deck…'

    socket.timeout(15000).emit('add-ai-seat', {
      seatId,
      deckSource,
      deckId,
      aiName,
      difficulty,
      policy: difficulty,
    }, (error: Error | null, response: ServerResponse) => {
      aiSeatSubmit.disabled = false
      if (error) {
        aiSeatStatus.textContent = 'The table server did not respond.'
        return
      }
      if (!response.ok) {
        aiSeatStatus.textContent = response.error ?? 'Unable to add AI opponent.'
        return
      }
      closeAiSeatDialog()
      showTableNotice(`${response.playerName ?? 'AI'} joined Seat ${seatId}.`, 'success')
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-seat-action]').forEach((button) => {
    button.addEventListener('click', () => {
      claimOrLeaveSeat(Number(button.dataset.seatAction))
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-rename-seat]').forEach((button) => {
    button.addEventListener('click', () => {
      const seatId = Number(button.dataset.renameSeat)
      if (!Number.isSafeInteger(seatId)) return
      openSeatNameDialog(seatId, 'rename')
    })
  })

  return {
    openSeatNameDialog,
    claimOrLeaveSeat,
    openAiSeatDialog,
    removeAiSeat,
  }
}
