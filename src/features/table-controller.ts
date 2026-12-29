import type { SeatSnapshot, ServerVersionPayload } from '../models.ts'
import { socket } from '../services/socket.ts'
import { createTableLifecycleUi } from './table-lifecycle-ui.ts'
import { createTableSocketSync } from '../services/table-socket-sync.ts'
import { createTableStore, getSeatDisplayName } from '../state/table-store.ts'
import { createCardPreview } from '../ui/card-preview.ts'
import { createAutoTapDialogController } from '../ui/auto-tap-dialog.ts'
import { installBrowserInteractionGuards } from '../ui/browser-ux-guards.ts'
import { createActivationDialog, createPromptDialog } from '../ui/prompt-dialog.ts'
import { createZoneAnimator } from '../ui/zone-animations.ts'
import { createBattlefieldRenderer } from '../ui/battlefield-renderer.ts'
import { createHandTrayRenderer } from '../ui/hand-tray-renderer.ts'
import { createSeatZonesRenderer } from '../ui/seat-zones-renderer.ts'
import { createTwoPlayerFocusController, resolveDisplayedHandSeat } from '../ui/table-hud.ts'
import { createPublicZoneRenderer } from '../ui/public-zone-renderer.ts'
import { createZoneChangeSidebar } from '../ui/zone-change-sidebar.ts'
import { createTableDrawersAndLog } from '../ui/table-drawers-and-log.ts'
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

  let cleanupController = () => {}

  try {
    installBrowserInteractionGuards(document)
    const store = createTableStore(tableId)
    const cardPreview = createCardPreview()
    const zoneAnimator = createZoneAnimator(document)
    const dialogGalleryContext = {
      getSeats: store.getSeats,
      getTurnState: store.getTurnState,
      getSeatDisplayName,
      cardPreview,
    }
    const autoTapDialog = createAutoTapDialogController(document, cardPreview, dialogGalleryContext)
    const activationDialog = createActivationDialog(document, dialogGalleryContext)
    const promptDialog = createPromptDialog(document, dialogGalleryContext)

    const openAddAiButton = document.querySelector<HTMLButtonElement>('#open-add-ai')!
    const importButton = document.querySelector<HTMLButtonElement>('#open-deck-import')!
    const opponentHandFan = document.querySelector<HTMLElement>('#opponent-hand-fan')!
    const playerSwitcher = document.querySelector<HTMLElement>('#player-switcher')!
    const toggleHandTrayButton = document.querySelector<HTMLButtonElement>('#toggle-hand-tray')!
    const frontendVersionLabel = document.querySelector<HTMLElement>('#frontend-version')!
    const backendVersionLabel = document.querySelector<HTMLElement>('#backend-version')!
    frontendVersionLabel.textContent = `v${FRONTEND_VERSION}`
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

    const drawersAndLog = createTableDrawersAndLog({
      socket,
      store,
      cardPreview,
      promptDialog,
      tableNotice,
      resetBoardButton,
      onStackItemContextMenu: (event, element, sourceCardId) => {
        contextMenuController.openCardContextMenu(event, element, sourceCardId)
      },
    })
    const { showTableNotice, setToolsDrawerOpen } = drawersAndLog

    const tableLifecycleUi = createTableLifecycleUi({
      socket,
      store,
      tableId,
      promptDialog,
      showTableNotice,
      onNavigateHome: options.onNavigateHome,
      onShowReplayFrame: (seats, turnState, gameLogLength) => {
        drawersAndLog.setReplayGameLogLimit(gameLogLength ?? null)
        store.setTurnState(turnState)
        renderTable(seats)
      },
    })

    const deckImporter = initializeDeckImport(
      store.ownedSeat,
      cardPreview,
      promptDialog,
      (message, state) => showTableNotice(message, state),
    )
    const libraryActions = initializeLibraryActions(
      store.ownedSeat,
      (card, sourceZone, onComplete, onCancel) => spellCastController.openRulesCastDialog(card, sourceZone, onComplete, onCancel),
      store.getTurnState,
      cardPreview,
      store.isTableReadOnly,
      dialogGalleryContext,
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
      galleryContext: dialogGalleryContext,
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
      cardPreview,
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
      cardPreview,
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
      galleryContext: dialogGalleryContext,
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
      onRenderHand: () => handTrayRenderer.renderHand(resolveDisplayedHandSeat(store)),
      onRenderSideboard: (seat) => sideboardController.render(seat),
      onUpdateLibraryControls: () => libraryActions.updateControls(),
      onRenderPlanechaseAndSubgameHud: () => seatZonesRenderer.renderPlanechaseHud(),
      onRenderGameLog: drawersAndLog.renderGameLog,
      onAppendGameLogEntry: drawersAndLog.appendGameLogEntry,
      onClearGameLog: drawersAndLog.clearGameLog,
      onRenderZoneViewers: (viewers) => publicZoneRenderer.renderZoneViewers(viewers),
      onRemoveLibrarySearchCard: (cardId) => librarySearchController.removeLibrarySearchCard(cardId),
      onTableMetaUpdated: (meta) => {
        tableLifecycleUi.applyTableMeta(meta)
        if (!tableLifecycleUi.isViewingHistoricalReplayFrame() && store.getSeats().length > 0) {
          renderTable(store.getSeats())
        }
      },
      onTableNotFound: () => {
        tableLifecycleUi.showTableNotFound()
      },
      onTableDeleted: () => {
        options.onNavigateHome?.()
      },
      isViewingHistoricalReplayFrame: tableLifecycleUi.isViewingHistoricalReplayFrame,
      onUpdateLiveSnapshot: tableLifecycleUi.setLiveSnapshot,
      onApplyReadOnlyLocks: () => {
        if (store.isTableReadOnly()) tableLifecycleUi.applyReadOnlyButtonLocks()
      },
      initialServerVersion: options.initialServerVersion ?? null,
      zoneAnimator,
      judgeDrawer: drawersAndLog.judgeDrawer,
    })

    const librarySearchController = createLibrarySearchController({
      socket,
      cardPreview,
      getSeats: store.getSeats,
      ownedSeat: store.ownedSeat,
      isTableReadOnly: store.isTableReadOnly,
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
      isTableReadOnly: store.isTableReadOnly,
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
      openCardInspect: (cardId) => { drawersAndLog.cardInspectDialog.openByCardId(cardId) },
      openAskJudge: (cardId) => { drawersAndLog.openAskJudgeForCardId(cardId) },
      paySearchLockExemption: specialActionsController.paySearchLockExemption,
      discardCirclingVultures: specialActionsController.discardCirclingVultures,
      openChangePrinting: (cardId) => {
        if (store.isTableReadOnly()) return
        const card = store.getSeats().filter((seat) => seat.isMine).flatMap((seat) => seat.battlefieldCards).find((item) => item.id === cardId)
        if (!card || card.isFlipped) return
        deckImporter.openChangePrinting({
          cardId: card.id,
          cardName: card.name,
          currentScryfallUri: card.scryfall_uri,
          currentImageUrl: card.imageUrl,
          type_line: card.type_line,
          power: card.power,
          toughness: card.toughness,
          colors: card.colors,
          keywords: card.keywords,
          oracle_text: card.oracle_text,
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
      isTableReadOnly: store.isTableReadOnly,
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

    const handTrayRenderer = createHandTrayRenderer({
      socket,
      store,
      cardPreview,
      toggleHandTrayButton,
      playerHandTray,
      playerHandCount,
      playerHandCards,
      setCardDragImage: dndAndSelection.setCardDragImage,
      openCardContextMenu: contextMenuController.openCardContextMenu,
      playLand: landController.playLand,
      openRulesCastDialog: spellCastController.openRulesCastDialog,
    })

    const seatZonesRenderer = createSeatZonesRenderer({
      socket,
      store,
      cardPreview,
      promptDialog,
      resetBoardButton,
      setCardDragImage: dndAndSelection.setCardDragImage,
      openCardContextMenu: contextMenuController.openCardContextMenu,
      playLand: landController.playLand,
      openRulesCastDialog: spellCastController.openRulesCastDialog,
      activateKeywordAbility: abilityActivationController.activateKeywordAbility,
      drawSupplementalCard: socketSync.drawSupplementalCard,
      adjustSeatLife: socketSync.adjustSeatLife,
      showTableNotice,
    })

    const focusViewController = createTwoPlayerFocusController({
      socket,
      store,
      opponentHandFan,
      playerSwitcher,
      toolsDrawer: drawersAndLog.toolsDrawer,
      setToolsDrawerOpen,
      claimOrLeaveSeat: seatAndAiDialogs.claimOrLeaveSeat,
      openAiSeatDialog: seatAndAiDialogs.openAiSeatDialog,
      removeAiSeat: seatAndAiDialogs.removeAiSeat,
      adjustSeatLife: socketSync.adjustSeatLife,
      onRenderHand: (seat) => handTrayRenderer.renderHand(seat),
    })

    window.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"], dialog[open]')) return
      focusViewController.cycleOpponentSeat(event.key === 'ArrowLeft' ? -1 : 1)
    })

    const priorityAndTurnControls = createPriorityAndTurnControls({
      socket,
      store,
      promptDialog,
      stackPanelController: drawersAndLog.stackPanelController,
      judgeDrawer: drawersAndLog.judgeDrawer,
      applyTwoPlayerFocusView: focusViewController.applyTwoPlayerFocusView,
      showTableNotice,
      onSyncSpecialActions: specialActionsController.sync,
      galleryContext: dialogGalleryContext,
    })

    const zoneChangeSidebar = createZoneChangeSidebar(cardPreview)

    function renderTable(seats: SeatSnapshot[]): void {
      zoneAnimator.captureBeforeRender()
      store.setSeats(seats)
      zoneChangeSidebar.observeSeats(seats, store.getTurnState())
      librarySearchController.syncOnTableUpdate()
      priorityAndTurnControls.renderTurnIndicator()
      store.pruneSelectionToLiveSeats(seats)
      const mine = store.ownedSeat()
      const isReadOnly = store.isTableReadOnly()
      occupiedSeatCount.textContent = String(seats.filter((seat) => seat.occupied).length)
      importButton.disabled = !socket.connected || isReadOnly
      openAddAiButton.disabled = !socket.connected || isReadOnly
      deckImporter.updateAvailability(Boolean(mine) && !isReadOnly)

      for (const seat of seats) {
        seatZonesRenderer.renderSeatHeaderAndUtilityZones(seat, seats, mine)
        battlefieldRenderer.renderBattlefield(seat)
        seatZonesRenderer.renderCommandZones(seat)
        seatZonesRenderer.renderSupplementalLibrary(seat)
        seatZonesRenderer.renderManaCounters(seat)
        seatZonesRenderer.renderCommanderDamage(seat)
      }

      seatZonesRenderer.renderPlanechaseHud()
      handTrayRenderer.renderHand(resolveDisplayedHandSeat(store, seats))
      const viewedPublicZone = store.getViewedPublicZone()
      if (publicZoneDialog.open && viewedPublicZone) {
        const viewedSeat = seats.find((seat) => seat.id === viewedPublicZone.seatId)
        if (viewedSeat) publicZoneRenderer.renderPublicZone(viewedSeat, viewedPublicZone.zone)
      }
      sideboardController.render(mine)
      libraryActions.updateControls()
      focusViewController.applyTwoPlayerFocusView()
      if (isReadOnly) {
        tableLifecycleUi.applyReadOnlyButtonLocks()
      }
      zoneAnimator.animateAfterRender(store.getSeats(), store.getTurnState().stack ?? [])
    }

    bindBoardstateExportButton({
      button: exportBoardstateButton,
      frontendVersion: FRONTEND_VERSION,
      tableId,
      isConnected: () => socket.connected,
      showTableNotice,
    })

    cleanupController = () => {
      tableLifecycleUi.destroy()
      drawersAndLog.destroy()
      deckImporter.destroy()
      priorityAndTurnControls.destroy()
      autoTapDialog.destroy()
      activationDialog.destroy()
      promptDialog.destroy()
      cardPreview.destroy()
      zoneChangeSidebar.destroy()
      socketSync.destroy()
      document.body.classList.remove('is-subgame-active', 'is-subgame-nested')
    }
  } finally {
    window.addEventListener = origWindowAdd
    document.addEventListener = origDocumentAdd
    socket.on = origSocketOn
  }

  return {
    destroy(): void {
      cleanupController()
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
