import type {
  GameLogEntry,
  JudgeAskResponse,
  ResetBoardVoteRequestedPayload,
  ResetBoardVoteResolvedPayload,
  ServerResponse,
} from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import { getSeatDisplayName, type TableStore } from '../state/table-store.ts'
import { createCardInspectDialog } from './card-inspect.ts'
import type { createCardPreview } from './card-preview.ts'
import { createJudgeDrawer } from './judge-drawer.ts'
import type { PromptDialog } from './prompt-dialog.ts'
import { createStackPanelController } from './stack-panel.ts'

type CardPreview = ReturnType<typeof createCardPreview>

export type TableDrawersAndLogDeps = {
  socket: TableSocket
  store: TableStore
  cardPreview: CardPreview
  promptDialog: PromptDialog
  tableNotice: HTMLOutputElement
  resetBoardButton: HTMLButtonElement
  onStackItemContextMenu: (event: MouseEvent, element: HTMLElement, sourceCardId: string) => void
}

export function createTableDrawersAndLog(deps: TableDrawersAndLogDeps) {
  const {
    socket,
    store,
    cardPreview,
    promptDialog,
    tableNotice,
    resetBoardButton,
    onStackItemContextMenu,
  } = deps

  const openGameLogButton = document.querySelector<HTMLButtonElement>('#open-game-log')!
  const openToolsDrawerButton = document.querySelector<HTMLButtonElement>('#open-tools-drawer')!
  const toolsDrawer = document.querySelector<HTMLElement>('#tools-drawer')!
  const toolsDrawerCloseButton = document.querySelector<HTMLButtonElement>('#tools-drawer-close')!
  const stackPanel = document.querySelector<HTMLElement>('#stack-panel')!
  const stackPanelList = document.querySelector<HTMLElement>('#stack-panel-list')!
  const stackCountBadge = document.querySelector<HTMLElement>('#stack-count-badge')!
  const stackToggleButton = document.querySelector<HTMLButtonElement>('#stack-toggle')!
  const stackPanelCloseButton = document.querySelector<HTMLButtonElement>('#stack-panel-close')!
  const gameLogDialog = document.querySelector<HTMLDialogElement>('#game-log-dialog')!
  const gameLogEntries = document.querySelector<HTMLOListElement>('#game-log-entries')!
  const gameLogEmpty = document.querySelector<HTMLElement>('#game-log-empty')!

  let noticeFadeTimer: number | null = null
  let noticeClearTimer: number | null = null

  function clearNoticeTimers(): void {
    if (noticeFadeTimer !== null) {
      window.clearTimeout(noticeFadeTimer)
      noticeFadeTimer = null
    }
    if (noticeClearTimer !== null) {
      window.clearTimeout(noticeClearTimer)
      noticeClearTimer = null
    }
  }

  function clearTableNotice(): void {
    clearNoticeTimers()
    tableNotice.classList.remove('is-fading')
    tableNotice.textContent = ''
  }

  function showTableNotice(message: string, state: 'error' | 'success' = 'error'): void {
    clearNoticeTimers()
    tableNotice.classList.remove('is-fading')
    tableNotice.dataset.state = state
    tableNotice.textContent = message
    if (!message) return
    noticeFadeTimer = window.setTimeout(() => {
      tableNotice.classList.add('is-fading')
      noticeClearTimer = window.setTimeout(() => {
        tableNotice.textContent = ''
        tableNotice.classList.remove('is-fading')
        noticeFadeTimer = null
        noticeClearTimer = null
      }, 260)
    }, 4200)
  }

  tableNotice.addEventListener('click', clearTableNotice)

  function setToolsDrawerOpen(open: boolean): void {
    toolsDrawer.hidden = !open
    openToolsDrawerButton.setAttribute('aria-expanded', String(open))
    openToolsDrawerButton.classList.toggle('is-active', open)
    if (open && judgeDrawer.isOpen()) judgeDrawer.setOpen(false)
    if (open && gameLogDialog.open) {
      gameLogDialog.close()
      openGameLogButton.setAttribute('aria-expanded', 'false')
      openGameLogButton.classList.remove('is-active')
    }
  }

  const judgeDrawer = createJudgeDrawer({
    drawer: document.querySelector<HTMLElement>('#judge-drawer')!,
    tabButton: document.querySelector<HTMLButtonElement>('#open-judge-drawer')!,
    closeButton: document.querySelector<HTMLButtonElement>('#judge-drawer-close')!,
    hasClaimedSeat: () => Boolean(store.getSeats().find((seat) => seat.isMine)),
    onOpenChange: (isOpen) => {
      if (!isOpen) return
      if (!toolsDrawer.hidden) setToolsDrawerOpen(false)
      if (gameLogDialog.open) {
        gameLogDialog.close()
        openGameLogButton.setAttribute('aria-expanded', 'false')
        openGameLogButton.classList.remove('is-active')
      }
    },
    askJudge: (payload) => new Promise<JudgeAskResponse>((resolve) => {
      if (!socket.connected) {
        resolve({ ok: false, error: 'Disconnected from table server.' })
        return
      }
      socket.timeout(30000).emit('ask-judge', payload, (error: Error | null, response: JudgeAskResponse) => {
        if (error) resolve({ ok: false, error: 'The Judge timed out or did not respond.' })
        else resolve(response ?? { ok: false, error: 'No response from the Judge.' })
      })
    }),
    clearJudge: (scope) => new Promise<{ ok: boolean; error?: string }>((resolve) => {
      if (!socket.connected) {
        resolve({ ok: false, error: 'Disconnected from table server.' })
        return
      }
      socket.timeout(5000).emit('clear-judge-chat', { scope }, (error: Error | null, response: ServerResponse) => {
        if (error) resolve({ ok: false, error: 'The table server did not respond.' })
        else resolve({ ok: Boolean(response?.ok), error: response?.error })
      })
    }),
  })

  function openAskJudgeForCardId(cardId: string): void {
    const focus = store.resolveJudgeFocusForCardId(cardId)
    if (focus) judgeDrawer.openWithFocus(focus)
    else judgeDrawer.setOpen(true)
  }

  const cardInspectDialog = createCardInspectDialog({
    getSeats: store.getSeats,
    getTurnState: store.getTurnState,
    getSeatDisplayName,
    onAskJudge: (cardId) => openAskJudgeForCardId(cardId),
  })

  const stackPanelController = createStackPanelController({
    panel: stackPanel,
    list: stackPanelList,
    countBadge: stackCountBadge,
    toggleButton: stackToggleButton,
    closeButton: stackPanelCloseButton,
    cardPreview,
    onHighlightTargetCards: (cardIds) => {
      const targetSet = new Set(cardIds)
      document.querySelectorAll<HTMLElement>('.face-up-card').forEach((element) => {
        element.classList.toggle('is-stack-target-highlight', targetSet.has(element.dataset.battlefieldCardId ?? ''))
      })
    },
    onStackItemContextMenu: (event, element, item) => {
      if (!item.sourceCardId) return
      onStackItemContextMenu(event, element, item.sourceCardId)
    },
    onAskJudge: (item) => {
      judgeDrawer.openWithFocus({ stackObjectId: item.id, name: item.label, isHiddenZone: item.isFaceDown })
    },
  })

  let fullGameLog: GameLogEntry[] = []
  let replayGameLogLimit: number | null = null

  function normalizeAndSortGameLog(entries: GameLogEntry[]): Array<GameLogEntry & { repeatCount: number }> {
    const sorted = [...entries].sort((a, b) =>
      (b.turnNumber - a.turnNumber) || (b.timestamp - a.timestamp))
    const collapsed: Array<GameLogEntry & { repeatCount: number }> = []
    for (const entry of sorted) {
      const prev = collapsed.at(-1)
      if (prev && prev.turnNumber === entry.turnNumber && prev.message === entry.message && prev.kind === entry.kind) {
        prev.repeatCount += 1
      } else {
        collapsed.push({ ...entry, repeatCount: 1 })
      }
    }
    return collapsed
  }

  function createGameLogDomNode(entry: GameLogEntry & { repeatCount?: number }): HTMLLIElement {
    const item = document.createElement('li')
    item.className = 'game-log-entry'
    item.dataset.kind = entry.kind
    const turn = document.createElement('span')
    turn.className = 'game-log-turn'
    turn.textContent = `TURN ${entry.turnNumber}`
    const time = document.createElement('time')
    time.className = 'game-log-time'
    time.dateTime = new Date(entry.timestamp).toISOString()
    time.textContent = new Date(entry.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    const message = document.createElement('span')
    message.className = 'game-log-message'
    message.textContent = (entry.repeatCount ?? 1) > 1
      ? `${entry.message} (×${entry.repeatCount})`
      : entry.message
    item.append(turn, time, message)
    return item
  }

  function renderVisibleGameLog(): void {
    const rawVisible = replayGameLogLimit !== null
      ? fullGameLog.slice(0, replayGameLogLimit)
      : fullGameLog
    const visible = normalizeAndSortGameLog(rawVisible)
    gameLogEntries.replaceChildren(...visible.map(createGameLogDomNode))
    gameLogEmpty.hidden = visible.length > 0
    if (visible.length > 0) {
      gameLogEntries.scrollTop = 0
    }
  }

  function appendGameLogEntry(entry: GameLogEntry): void {
    fullGameLog.push(entry)
    if (replayGameLogLimit !== null) return
    renderVisibleGameLog()
  }

  function renderGameLog(entries: GameLogEntry[]): void {
    fullGameLog = [...entries]
    renderVisibleGameLog()
  }

  function clearGameLog(): void {
    fullGameLog = []
    renderVisibleGameLog()
  }

  function setReplayGameLogLimit(limit: number | null): void {
    replayGameLogLimit = typeof limit === 'number' && Number.isFinite(limit)
      ? Math.max(0, Math.floor(limit))
      : null
    renderVisibleGameLog()
  }

  openToolsDrawerButton.addEventListener('click', () => setToolsDrawerOpen(Boolean(toolsDrawer.hidden)))
  toolsDrawerCloseButton.addEventListener('click', () => setToolsDrawerOpen(false))

  resetBoardButton.addEventListener('click', () => {
    if (!socket.connected || store.isTableReadOnly()) return
    void (async () => {
      const confirmed = await promptDialog.confirm(
        'Reset table',
        'Reset the whole table? This clears every deck, card, hand, life total, and seat. This cannot be undone.',
        { confirmLabel: 'Reset table', cancelLabel: 'Cancel', eyebrow: 'RESET BOARD' },
      )
      if (!confirmed || store.isTableReadOnly()) return
      socket.timeout(5000).emit('reset-board', (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to reset the table.')
        else if (response.votePending) {
          showTableNotice('Reset vote sent to the other seated players.', 'success')
        }
      })
    })()
  })

  let activeResetVoteId: string | null = null

  function onResetVoteRequested(payload: ResetBoardVoteRequestedPayload): void {
    const mySeat = store.getSeats().find((seat) => seat.isMine && seat.occupied)
    if (!mySeat || mySeat.id === payload.initiatorSeatId) return
    if (activeResetVoteId === payload.voteId) return
    activeResetVoteId = payload.voteId
    void (async () => {
      const approved = await promptDialog.confirm(
        'Reset table vote',
        `${payload.initiatorName} wants to reset the whole table. Clear every deck, card, hand, life total, and seat?`,
        { confirmLabel: 'Approve reset', cancelLabel: 'Decline', eyebrow: 'RESET VOTE' },
      )
      if (activeResetVoteId === payload.voteId) activeResetVoteId = null
      socket.timeout(5000).emit('respond-reset-board-vote', { voteId: payload.voteId, approve: approved }, () => {})
    })()
  }

  function onResetVoteResolved(payload: ResetBoardVoteResolvedPayload): void {
    if (activeResetVoteId === payload.voteId) activeResetVoteId = null
    if (!payload.approved) {
      showTableNotice(`Table reset declined by ${payload.declinedByName ?? 'a player'}.`)
    }
  }

  socket.on('reset-board-vote-requested', onResetVoteRequested)
  socket.on('reset-board-vote-resolved', onResetVoteResolved)

  openGameLogButton.addEventListener('click', () => {
    if (gameLogDialog.open) {
      gameLogDialog.close()
      openGameLogButton.setAttribute('aria-expanded', 'false')
      openGameLogButton.classList.remove('is-active')
    } else {
      setToolsDrawerOpen(false)
      if (judgeDrawer.isOpen()) judgeDrawer.setOpen(false)
      gameLogDialog.show()
      openGameLogButton.setAttribute('aria-expanded', 'true')
      openGameLogButton.classList.add('is-active')
    }
  })
  gameLogDialog.addEventListener('close', () => {
    openGameLogButton.setAttribute('aria-expanded', 'false')
    openGameLogButton.classList.remove('is-active')
  })
  document.querySelector<HTMLButtonElement>('#game-log-close')!.addEventListener('click', () => {
    gameLogDialog.close()
  })

  return {
    toolsDrawer,
    judgeDrawer,
    cardInspectDialog,
    stackPanelController,
    showTableNotice,
    setToolsDrawerOpen,
    openAskJudgeForCardId,
    appendGameLogEntry,
    renderGameLog,
    clearGameLog,
    setReplayGameLogLimit,
    destroy: () => {
      clearNoticeTimers()
      socket.off('reset-board-vote-requested', onResetVoteRequested)
      socket.off('reset-board-vote-resolved', onResetVoteResolved)
    },
  }
}
