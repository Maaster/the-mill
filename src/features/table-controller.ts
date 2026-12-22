import type { SeatSnapshot, ServerResponse, ServerVersionPayload } from '../models.ts'
import { socket } from '../services/socket.ts'
import { createTableLifecycleUi } from './table-lifecycle-ui.ts'
import { createTableSocketSync } from '../services/table-socket-sync.ts'
import { createTableStore, getSeatDisplayName, type GameLogEntry } from '../state/table-store.ts'
import { createCardPreview } from '../ui/card-preview.ts'
import { createCardInspectDialog } from '../ui/card-inspect.ts'
import { createJudgeDrawer, type JudgeAskResponse } from '../ui/judge-drawer.ts'
import { createAutoTapDialogController } from '../ui/auto-tap-dialog.ts'
import { createActivationDialog, createPromptDialog } from '../ui/prompt-dialog.ts'
import { createStackPanelController } from '../ui/stack-panel.ts'
import { createZoneAnimator } from '../ui/zone-animations.ts'
import { createBattlefieldRenderer } from '../ui/battlefield-renderer.ts'
import { createHandAndZonesRenderer } from '../ui/hand-and-zones-renderer.ts'
import { createPublicZoneRenderer } from '../ui/public-zone-renderer.ts'
import { FRONTEND_VERSION } from '../version.ts'
import { initializeDeckImport } from './deck-importer.ts'
import { initializeLibraryActions } from './library-actions.ts'
import { createSideboardController } from './sideboard.ts'
import { createLandController } from './land-controller.ts'
import { createSpellCastController } from './spell-cast-controller.ts'
import { createAbilityActivationController } from './ability-activation-controller.ts'
import { createCombatDialogsController } from './combat-dialogs.ts'
import { createSpecialActionsController } from './special-actions-controller.ts'
import { createCardContextMenuController } from './card-context-menu.ts'
import { createLibrarySearchController } from './library-search-controller.ts'
import { createSeatAndAiDialogs } from './seat-and-ai-dialogs.ts'
import { createPlayerStatsDialog } from './player-stats-dialog.ts'
import { createPriorityAndTurnControls } from './priority-and-turn-controls.ts'
import { initializeTableDndAndSelection } from './table-dnd-and-selection.ts'
import { bindBoardstateExportButton } from './boardstate-export.ts'

export type TableControllerHandle = {
  destroy: () => void
}

export function initializeTable(
  tableId = 'default',
  options: { onNavigateHome?: () => void; initialServerVersion?: ServerVersionPayload | null } = {},
): TableControllerHandle {
  const trackedDomListeners: Array<{
    target: EventTarget
    type: string
    listener: EventListenerOrEventListenerObject
    options?: boolean | AddEventListenerOptions
  }> = []
  const trackedSocketListeners: Array<{ event: string; listener: (...args: unknown[]) => void }> = []

  const origWindowAdd = window.addEventListener.bind(window)
  const origDocumentAdd = document.addEventListener.bind(document)
  const origSocketOn = socket.on.bind(socket)

  window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
    trackedDomListeners.push({ target: window, type, listener, options: opts })
    return origWindowAdd(type, listener, opts)
  }) as typeof window.addEventListener

  document.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
    trackedDomListeners.push({ target: document, type, listener, options: opts })
    return origDocumentAdd(type, listener, opts)
  }) as typeof document.addEventListener

  socket.on = ((event: string, listener: (...args: unknown[]) => void) => {
    trackedSocketListeners.push({ event, listener })
    return origSocketOn(event as never, listener as never)
  }) as typeof socket.on

  let destroySocketSync = () => {}
  let clearNoticeTimers = () => {}

  try {
  const store = createTableStore(tableId)
  const cardPreview = createCardPreview()
  const zoneAnimator = createZoneAnimator(document)
  const autoTapDialog = createAutoTapDialogController(document, cardPreview)
  const activationDialog = createActivationDialog(document)
  const promptDialog = createPromptDialog(document)
  const openAddAiButton = document.querySelector<HTMLButtonElement>('#open-add-ai')!

  const importButton = document.querySelector<HTMLButtonElement>('#open-deck-import')!
  const openGameLogButton = document.querySelector<HTMLButtonElement>('#open-game-log')!
  const openToolsDrawerButton = document.querySelector<HTMLButtonElement>('#open-tools-drawer')!
  const toolsDrawer = document.querySelector<HTMLElement>('#tools-drawer')!
  const toolsDrawerCloseButton = document.querySelector<HTMLButtonElement>('#tools-drawer-close')!
  const opponentHandFan = document.querySelector<HTMLElement>('#opponent-hand-fan')!
  const playerSwitcher = document.querySelector<HTMLElement>('#player-switcher')!
  const stackPanel = document.querySelector<HTMLElement>('#stack-panel')!
  const stackPanelList = document.querySelector<HTMLElement>('#stack-panel-list')!
  const stackCountBadge = document.querySelector<HTMLElement>('#stack-count-badge')!
  const stackToggleButton = document.querySelector<HTMLButtonElement>('#stack-toggle')!
  const stackPanelCloseButton = document.querySelector<HTMLButtonElement>('#stack-panel-close')!
  const toggleHandTrayButton = document.querySelector<HTMLButtonElement>('#toggle-hand-tray')!
  const frontendVersionLabel = document.querySelector<HTMLElement>('#frontend-version')!
  const backendVersionLabel = document.querySelector<HTMLElement>('#backend-version')!
  frontendVersionLabel.textContent = `v${FRONTEND_VERSION}`
  const gameLogDialog = document.querySelector<HTMLDialogElement>('#game-log-dialog')!
  const gameLogEntries = document.querySelector<HTMLOListElement>('#game-log-entries')!
  const gameLogEmpty = document.querySelector<HTMLElement>('#game-log-empty')!
  const exportBoardstateButton = document.querySelector<HTMLButtonElement>('#export-boardstate')!
  const resetBoardButton = document.querySelector<HTMLButtonElement>('#reset-board')!
  const tableNotice = document.querySelector<HTMLOutputElement>('#table-notice')!
  const connectionDot = document.querySelector<HTMLElement>('#connection-dot')!
  const connectionLabel = document.querySelector<HTMLElement>('#connection-label')!
  const occupiedSeatCount = document.querySelector<HTMLElement>('#occupied-seat-count')!
  const playerHandTray = document.querySelector<HTMLElement>('#player-hand-tray')!
  const playerHandCount = document.querySelector<HTMLElement>('#player-hand-count')!
  const playerHandCards = document.querySelector<HTMLDivElement>('#player-hand-cards')!
  const publicZoneDialog = document.querySelector<HTMLDialogElement>('#public-zone-dialog')!
  const publicZoneDialogTitle = document.querySelector<HTMLHeadingElement>('#public-zone-dialog-title')!
  const publicZoneCardList = document.querySelector<HTMLDivElement>('#public-zone-card-list')!
  const sideboardToggle = document.querySelector<HTMLButtonElement>('#toggle-sideboard')!
  const sideboardDrawer = document.querySelector<HTMLElement>('#sideboard-drawer')!
  const sideboardTotal = document.querySelector<HTMLElement>('#sideboard-total')!
  const sideboardList = document.querySelector<HTMLDivElement>('#owned-sideboard-list')!
  const sideboardEditorForm = document.querySelector<HTMLFormElement>('#sideboard-editor-form')!
  const sideboardCardInput = document.querySelector<HTMLInputElement>('#sideboard-card-input')!
  const sideboardClearButton = document.querySelector<HTMLButtonElement>('#sideboard-clear-button')!
  const deckActionStatus = document.querySelector<HTMLOutputElement>('#deck-action-status')!

  let noticeFadeTimer: number | null = null
  let noticeClearTimer: number | null = null
  function clearTableNotice(): void {
    if (noticeFadeTimer !== null) { window.clearTimeout(noticeFadeTimer); noticeFadeTimer = null }
    if (noticeClearTimer !== null) { window.clearTimeout(noticeClearTimer); noticeClearTimer = null }
    tableNotice.classList.remove('is-fading')
    tableNotice.textContent = ''
  }
  clearNoticeTimers = () => {
    if (noticeFadeTimer !== null) { window.clearTimeout(noticeFadeTimer); noticeFadeTimer = null }
    if (noticeClearTimer !== null) { window.clearTimeout(noticeClearTimer); noticeClearTimer = null }
  }
  tableNotice.addEventListener('click', clearTableNotice)

  const tableLifecycleUi = createTableLifecycleUi({
    socket,
    store,
    tableId,
    promptDialog,
    showTableNotice,
    onNavigateHome: options.onNavigateHome,
    onShowReplayFrame: (seats, turnState) => {
      store.setTurnState(turnState)
      renderTable(seats)
    },
  })

  function showTableNotice(message: string, state: 'error' | 'success' = 'error'): void {
    if (noticeFadeTimer !== null) { window.clearTimeout(noticeFadeTimer); noticeFadeTimer = null }
    if (noticeClearTimer !== null) { window.clearTimeout(noticeClearTimer); noticeClearTimer = null }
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
      contextMenuController.openCardContextMenu(event, element, item.sourceCardId)
    },
    onAskJudge: (item) => {
      judgeDrawer.openWithFocus({ stackObjectId: item.id, name: item.label, isHiddenZone: item.isFaceDown })
    },
  })

  function appendGameLogEntry(entry: GameLogEntry): void {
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
    message.textContent = entry.message
    item.append(turn, time, message)
    gameLogEntries.append(item)
    gameLogEmpty.hidden = true
    gameLogEntries.scrollTop = gameLogEntries.scrollHeight
  }

  function renderGameLog(entries: GameLogEntry[]): void {
    gameLogEntries.replaceChildren()
    gameLogEmpty.hidden = entries.length > 0
    entries.forEach(appendGameLogEntry)
  }

  function clearGameLog(): void {
    gameLogEntries.replaceChildren()
    gameLogEmpty.hidden = false
  }

  const deckImporter = initializeDeckImport(store.ownedSeat, cardPreview, promptDialog, (message, state) => showTableNotice(message, state))
  const libraryActions = initializeLibraryActions(
    store.ownedSeat,
    (card, sourceZone, onComplete, onCancel) => spellCastController.openRulesCastDialog(card, sourceZone, onComplete, onCancel),
    store.getTurnState,
    cardPreview,
  )

  const landController = createLandController({
    doc: document,
    socket,
    promptDialog,
    getSeats: store.getSeats,
    getTurnState: store.getTurnState,
    ownedSeat: store.ownedSeat,
    showTableNotice,
    onCastSpellFace: (card) => spellCastController.openRulesCastDialog(card),
  })

  const spellCastController = createSpellCastController({
    doc: document,
    socket,
    promptDialog,
    autoTapDialog,
    getSeats: store.getSeats,
    getTurnState: store.getTurnState,
    ownedSeat: store.ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    getLandManaAbilityChoices: landController.getLandManaAbilityChoices,
    isLandManaOptionAvailable: landController.isLandManaOptionAvailable,
  })

  const abilityActivationController = createAbilityActivationController({
    socket,
    activationDialog,
    promptDialog,
    autoTapDialog,
    getSeats: store.getSeats,
    getTurnState: store.getTurnState,
    ownedSeat: store.ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    getLandManaAbilityChoices: landController.getLandManaAbilityChoices,
    isLandManaOptionAvailable: landController.isLandManaOptionAvailable,
    resetCastContext: spellCastController.resetCastContext,
    closeCardContextMenu: (restoreFocus?: boolean) => contextMenuController.closeCardContextMenu(restoreFocus),
  })

  const combatDialogs = createCombatDialogsController({
    doc: document,
    socket,
    getSeats: store.getSeats,
    getTurnState: store.getTurnState,
    ownedSeat: store.ownedSeat,
    getSeatDisplayName,
    showTableNotice,
  })

  const specialActionsController = createSpecialActionsController({
    doc: document,
    socket,
    autoTapDialog,
    getSeats: store.getSeats,
    getTurnState: store.getTurnState,
    ownedSeat: store.ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    getLandManaAbilityChoices: landController.getLandManaAbilityChoices,
    isLandManaOptionAvailable: landController.isLandManaOptionAvailable,
  })

  const seatAndAiDialogs = createSeatAndAiDialogs({
    socket,
    store,
    tableNotice,
    showTableNotice,
    setToolsDrawerOpen,
  })

  createPlayerStatsDialog({ setToolsDrawerOpen })

  const socketSync = createTableSocketSync({
    socket,
    store,
    connectionDot,
    connectionLabel,
    frontendVersionLabel,
    backendVersionLabel,
    tableNotice,
    deckActionStatus,
    showTableNotice,
    onRenderTable: (seats) => renderTable(seats),
    onRenderTurnIndicator: () => priorityAndTurnControls.renderTurnIndicator(),
    onRenderBattlefield: (seat) => battlefieldRenderer.renderBattlefield(seat),
    onRenderHand: (seat) => handAndZonesRenderer.renderHand(seat),
    onRenderSideboard: (seat) => sideboardController.render(seat),
    onUpdateLibraryControls: () => libraryActions.updateControls(),
    onRenderPlanechaseAndSubgameHud: () => handAndZonesRenderer.renderPlanechaseHud(),
    onRenderGameLog: renderGameLog,
    onAppendGameLogEntry: appendGameLogEntry,
    onClearGameLog: clearGameLog,
    onRenderZoneViewers: (viewers) => publicZoneRenderer.renderZoneViewers(viewers),
    onRemoveLibrarySearchCard: (cardId) => librarySearchController.removeLibrarySearchCard(cardId),
    onTableMetaUpdated: (meta) => {
      tableLifecycleUi.applyTableMeta(meta)
      if (store.getSeats().length > 0) renderTable(store.getSeats())
    },
    onTableNotFound: () => {
      tableLifecycleUi.showTableNotFound()
    },
    onTableDeleted: () => {
      options.onNavigateHome?.()
    },
    initialServerVersion: options.initialServerVersion ?? null,
    zoneAnimator,
    judgeDrawer,
  })
  destroySocketSync = () => socketSync.destroy()

  const librarySearchController = createLibrarySearchController({
    socket,
    cardPreview,
    getSeats: store.getSeats,
    ownedSeat: store.ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    setZoneView: socketSync.setZoneView,
    emitSetDungeonRoom: (cardId, roomIndex) => socketSync.emitCardMutation('set-dungeon-room', { cardId, roomIndex }),
    setCardDragImage: (event, element) => dndAndSelection.setCardDragImage(event, element),
    closeLibraryContextMenu: () => contextMenuController.closeLibraryContextMenu(),
    openCardContextMenu: (...args) => contextMenuController.openCardContextMenu(...args),
  })

  const contextMenuController = createCardContextMenuController({
    socket,
    activationDialog,
    promptDialog,
    libraryActions,
    getSeats: store.getSeats,
    getTurnState: store.getTurnState,
    ownedSeat: store.ownedSeat,
    getSelectedBattlefieldCardIds: store.getSelectedCardIds,
    getSeatDisplayName,
    showTableNotice,
    getCardActionIds: store.getCardActionIds,
    getActionBattlefieldCards: store.getActionBattlefieldCards,
    emitCardAction: socketSync.emitCardAction,
    openRulesCastDialog: spellCastController.openRulesCastDialog,
    playLand: landController.playLand,
    requestLandManaChoice: landController.requestLandManaChoice,
    getLandManaAbilityChoices: landController.getLandManaAbilityChoices,
    getLandManaAbilityLabel: landController.getLandManaAbilityLabel,
    openRegenerateCostDialog: abilityActivationController.openRegenerateCostDialog,
    openEquipCostDialog: abilityActivationController.openEquipCostDialog,
    activateKeywordAbility: abilityActivationController.activateKeywordAbility,
    openKeywordAbilityTargetDialog: abilityActivationController.openKeywordAbilityTargetDialog,
    openSpecializeAbilityDialog: abilityActivationController.openSpecializeAbilityDialog,
    openCrewAbilityDialog: abilityActivationController.openCrewAbilityDialog,
    openCraftAbilityDialog: abilityActivationController.openCraftAbilityDialog,
    runLandActivation: abilityActivationController.runLandActivation,
    getLandActivatedAbilityLabel: abilityActivationController.getLandActivatedAbilityLabel,
    getKeywordAbilityManaCost: abilityActivationController.getKeywordAbilityManaCost,
    openCombatChoice: combatDialogs.openCombatChoice,
    openLibrarySearch: librarySearchController.openLibrarySearch,
    moveCardToLibrary: socketSync.moveCardToLibrary,
    sortOwnedHandByManaValue: socketSync.sortOwnedHandByManaValue,
    openCardInspect: (cardId) => { cardInspectDialog.openByCardId(cardId) },
    openAskJudge: (cardId) => { openAskJudgeForCardId(cardId) },
    paySearchLockExemption: specialActionsController.paySearchLockExemption,
    discardCirclingVultures: specialActionsController.discardCirclingVultures,
    openChangePrinting: (cardId) => {
      const card = store.getSeats().filter((seat) => seat.isMine).flatMap((seat) => seat.battlefieldCards).find((item) => item.id === cardId)
      if (!card || card.isFlipped) return
      deckImporter.openChangePrinting({
        cardId: card.id,
        cardName: card.name,
        currentScryfallUri: card.scryfall_uri,
        currentImageUrl: card.imageUrl,
      })
    },
  })

  const sideboardController = createSideboardController({
    drawer: sideboardDrawer,
    list: sideboardList,
    total: sideboardTotal,
    toggle: sideboardToggle,
    editorForm: sideboardEditorForm,
    cardInput: sideboardCardInput,
    clearButton: sideboardClearButton,
    status: deckActionStatus,
    socket,
    cardPreview,
    getOwnedSeat: store.ownedSeat,
    getTurnState: store.getTurnState,
    onDragStart: (event, item, name) => {
      const bounds = item.getBoundingClientRect()
      store.resetDragAnchor()
      event.dataTransfer?.setDragImage(item, bounds.width / 2, bounds.height / 2)
      event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: 'sideboard', name }))
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
    },
    onMoveCard: socketSync.moveSideboardCard,
    onPlaySideboardCard: (card) => {
      if (/\bLand\b/i.test(card.type_line) && !card.rulesSpell) landController.playLand(card.id, {}, 'sideboard')
      else spellCastController.openRulesCastDialog(card, 'sideboard')
    },
  })

  const dndAndSelection = initializeTableDndAndSelection({
    socket,
    store,
    cardPreview,
    playerHandTray,
    playerHandCards,
    showTableNotice,
    emitCardMutation: socketSync.emitCardMutation,
    moveBattlefieldCard: socketSync.moveBattlefieldCard,
    moveTopCardToBattlefield: socketSync.moveTopCardToBattlefield,
    moveSideboardCard: socketSync.moveSideboardCard,
    moveCardToLibrary: socketSync.moveCardToLibrary,
    setCommandZoneCard: socketSync.setCommandZoneCard,
    moveCardToGraveyard: socketSync.moveCardToGraveyard,
    drawTopCard: socketSync.drawTopCard,
    drawSupplementalCard: socketSync.drawSupplementalCard,
    deleteSelectedBattlefieldCard: socketSync.deleteSelectedBattlefieldCard,
    removeLibrarySearchCard: librarySearchController.removeLibrarySearchCard,
    getLandManaAbilityChoices: landController.getLandManaAbilityChoices,
    requestLandManaChoice: landController.requestLandManaChoice,
    openCardContextMenu: contextMenuController.openCardContextMenu,
    openLibraryContextMenu: contextMenuController.openLibraryContextMenu,
  })

  const battlefieldRenderer = createBattlefieldRenderer({
    socket,
    store,
    cardPreview,
    setCardDragImage: dndAndSelection.setCardDragImage,
    openCardContextMenu: contextMenuController.openCardContextMenu,
    openDungeonRoomDialog: librarySearchController.openDungeonRoomDialog,
    adjustCardCounters: socketSync.adjustCardCounters,
    adjustCardNumberCounter: socketSync.adjustCardNumberCounter,
    adjustCardPowerToughness: socketSync.adjustCardPowerToughness,
  })

  const publicZoneRenderer = createPublicZoneRenderer({
    socket,
    store,
    cardPreview,
    publicZoneDialog,
    publicZoneDialogTitle,
    publicZoneCardList,
    setZoneView: socketSync.setZoneView,
    setCardDragImage: dndAndSelection.setCardDragImage,
    openCardContextMenu: contextMenuController.openCardContextMenu,
  })

  const handAndZonesRenderer = createHandAndZonesRenderer({
    socket,
    store,
    cardPreview,
    promptDialog,
    opponentHandFan,
    playerSwitcher,
    toggleHandTrayButton,
    playerHandTray,
    playerHandCount,
    playerHandCards,
    resetBoardButton,
    toolsDrawer,
    setToolsDrawerOpen,
    setCardDragImage: dndAndSelection.setCardDragImage,
    openCardContextMenu: contextMenuController.openCardContextMenu,
    playLand: landController.playLand,
    openRulesCastDialog: spellCastController.openRulesCastDialog,
    activateKeywordAbility: abilityActivationController.activateKeywordAbility,
    drawSupplementalCard: socketSync.drawSupplementalCard,
    claimOrLeaveSeat: seatAndAiDialogs.claimOrLeaveSeat,
    openAiSeatDialog: seatAndAiDialogs.openAiSeatDialog,
    removeAiSeat: seatAndAiDialogs.removeAiSeat,
    adjustSeatLife: socketSync.adjustSeatLife,
    showTableNotice,
  })

  const priorityAndTurnControls = createPriorityAndTurnControls({
    socket,
    store,
    promptDialog,
    stackPanelController,
    judgeDrawer,
    applyTwoPlayerFocusView: handAndZonesRenderer.applyTwoPlayerFocusView,
    showTableNotice,
    onSyncSpecialActions: specialActionsController.sync,
  })

  function renderTable(seats: SeatSnapshot[]): void {
    zoneAnimator.captureBeforeRender()
    store.setSeats(seats)
    librarySearchController.syncOnTableUpdate()
    priorityAndTurnControls.renderTurnIndicator()
    store.pruneSelectionToLiveSeats(seats)
    const mine = store.ownedSeat()
    const isReadOnly = store.isTableReadOnly()
    const isCompleted = store.isTableCompleted()
    occupiedSeatCount.textContent = String(seats.filter((seat) => seat.occupied).length)
    importButton.disabled = !socket.connected || isReadOnly
    openAddAiButton.disabled = !socket.connected || isReadOnly
    deckImporter.updateAvailability(Boolean(mine) && !isReadOnly)

    for (const seat of seats) {
      handAndZonesRenderer.renderSeatHeaderAndUtilityZones(seat, seats, mine)
      battlefieldRenderer.renderBattlefield(seat)
      handAndZonesRenderer.renderCommandZones(seat)
      handAndZonesRenderer.renderSupplementalLibrary(seat)
      handAndZonesRenderer.renderManaCounters(seat)
      handAndZonesRenderer.renderCommanderDamage(seat)
    }

    handAndZonesRenderer.renderPlanechaseHud()
    const reviewSeat = !mine && isCompleted
      ? (seats.find((s) => s.id === store.getSpectatorBottomSeatId())
        ?? seats.find((s) => s.occupied && s.handCards.length > 0)
        ?? seats.find((s) => s.occupied))
      : mine
    handAndZonesRenderer.renderHand(reviewSeat)
    const viewedPublicZone = store.getViewedPublicZone()
    if (publicZoneDialog.open && viewedPublicZone) {
      const viewedSeat = seats.find((seat) => seat.id === viewedPublicZone.seatId)
      if (viewedSeat) publicZoneRenderer.renderPublicZone(viewedSeat, viewedPublicZone.zone)
    }
    sideboardController.render(mine)
    libraryActions.updateControls()
    handAndZonesRenderer.applyTwoPlayerFocusView()
    if (isReadOnly) {
      tableLifecycleUi.applyReadOnlyButtonLocks()
    }
    zoneAnimator.animateAfterRender(store.getSeats(), store.getTurnState().stack ?? [])
  }

  openToolsDrawerButton.addEventListener('click', () => setToolsDrawerOpen(Boolean(toolsDrawer.hidden)))
  toolsDrawerCloseButton.addEventListener('click', () => setToolsDrawerOpen(false))

  bindBoardstateExportButton({
    button: exportBoardstateButton,
    frontendVersion: FRONTEND_VERSION,
    tableId,
    isConnected: () => socket.connected,
    showTableNotice,
  })

  resetBoardButton.addEventListener('click', () => {
    if (!socket.connected) return
    void (async () => {
      const confirmed = await promptDialog.confirm(
        'Reset table',
        'Reset the whole table? This clears every deck, card, hand, life total, and seat. This cannot be undone.',
        { confirmLabel: 'Reset table', cancelLabel: 'Cancel', eyebrow: 'RESET BOARD' },
      )
      if (!confirmed) return
      socket.timeout(5000).emit('reset-board', (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to reset the table.')
      })
    })()
  })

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
  } finally {
    window.addEventListener = origWindowAdd
    document.addEventListener = origDocumentAdd
    socket.on = origSocketOn
  }

  return {
    destroy(): void {
      clearNoticeTimers()
      destroySocketSync()
      for (const entry of trackedDomListeners) {
        entry.target.removeEventListener(entry.type, entry.listener, entry.options)
      }
      trackedDomListeners.length = 0
      for (const entry of trackedSocketListeners) {
        socket.off(entry.event as never, entry.listener as never)
      }
      trackedSocketListeners.length = 0
    },
  }
}
