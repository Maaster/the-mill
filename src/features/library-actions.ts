import type { InspectionPlacement, InspectionResolution, PendingInspection, PendingLandcycling, SeatSnapshot, ServerResponse, TurnState } from '../models.ts'
import { socket } from '../services/socket.ts'
import { attachDialogHideControl, type DialogGalleryContext } from '../ui/decision-dialog-chrome.ts'
import { createEffectDecisionDialog, type LibraryCardPreview } from './effect-decision-dialog.ts'
import {
  createUnifiedSearchDialogView,
  isSearchStyleInspection,
  renderTopDeckInspectionCards,
} from './library-search-dialog-view.ts'

export function initializeLibraryActions(
  ownedSeat: () => SeatSnapshot | undefined,
  castFromZone: (
    card: SeatSnapshot['handCards'][number],
    sourceZone: 'madness' | 'cascade' | 'discover'
      | 'effect',
    onComplete: () => void,
    onCancel: () => void,
  ) => void,
  getTurnState: () => TurnState,
  cardPreview?: LibraryCardPreview,
  isTableReadOnly: () => boolean = () => false,
  galleryContext?: DialogGalleryContext,
) {
  let pendingInspection: PendingInspection | null = null
  let pendingLandcycling: PendingLandcycling | null = null
  let isInspectingMore = false
  let isResolvingInspection = false
  let isResolvingLandcycling = false
  const deckActionStatus = document.querySelector<HTMLOutputElement>('#deck-action-status')!
  const untapButton = document.querySelector<HTMLButtonElement>('#untap-cards')!
  const quickActionsRow = document.querySelector<HTMLElement>('#phase-bar-quick-actions')
  const inspectionChoice = document.querySelector<HTMLElement>('#inspection-choice')!
  const inspectionTitle = document.querySelector<HTMLElement>('#inspection-title')
  const inspectionCards = document.querySelector<HTMLDivElement>('#inspection-cards')!
  const inspectionPrompt = document.querySelector<HTMLElement>('#inspection-prompt')!
  const inspectionMoreButton = document.querySelector<HTMLButtonElement>('#inspection-more-button')!
  const inspectionHideCtrl = inspectionChoice instanceof HTMLDialogElement
    ? attachDialogHideControl(
      document,
      inspectionChoice,
      () => inspectionTitle?.textContent ?? 'Top-card inspection',
      {
        existingButton: document.querySelector<HTMLButtonElement>('#inspection-hide'),
        cardPreview,
      },
    )
    : null
  const libraryActionButtons = document.querySelectorAll<HTMLButtonElement>('[data-library-action]')
  const landcyclingDialog = document.querySelector<HTMLDialogElement>('#landcycling-dialog')!
  const landcyclingEyebrow = landcyclingDialog.querySelector<HTMLElement>('.eyebrow')
  const landcyclingTitle = document.querySelector<HTMLHeadingElement>('#landcycling-title')!
  const landcyclingStatus = document.querySelector<HTMLOutputElement>('#landcycling-status')!
  const landcyclingFilter = document.querySelector<HTMLInputElement>('#landcycling-filter')
  const landcyclingCards = document.querySelector<HTMLDivElement>('#landcycling-card-choices')!
  const landcyclingFailButton = document.querySelector<HTMLButtonElement>('#landcycling-fail-to-find')!
  const landcyclingDeclineButton = document.querySelector<HTMLButtonElement>('#landcycling-decline-search')!
  const landcyclingHideCtrl = attachDialogHideControl(
    document,
    landcyclingDialog,
    () => landcyclingTitle.textContent ?? 'Search',
    {
      existingButton: document.querySelector<HTMLButtonElement>('#landcycling-hide'),
      cardPreview,
    },
  )

  function openInspectionContainer(): void {
    if (inspectionChoice instanceof HTMLDialogElement) {
      if (!inspectionChoice.open && !inspectionHideCtrl?.isTemporarilyHidden()) {
        inspectionHideCtrl?.supersedeOthers()
        inspectionChoice.showModal()
      }
    } else {
      inspectionChoice.hidden = false
    }
  }

  function closeInspectionContainer(): void {
    inspectionHideCtrl?.clearHidden()
    if (inspectionChoice instanceof HTMLDialogElement) {
      if (inspectionChoice.open) inspectionChoice.close()
    } else {
      inspectionChoice.hidden = true
    }
  }

  const effectDecisionDialog = createEffectDecisionDialog({
    ownedSeat,
    castFromZone,
    onStateChange: () => updateControls(),
    onOpenKeywordChoice: () => { if (landcyclingDialog.open) landcyclingDialog.close() },
    setDeckStatus: (state, text) => {
      deckActionStatus.dataset.state = state
      deckActionStatus.textContent = text
    },
    cardPreview,
    galleryContext,
  })

  const searchDialogView = createUnifiedSearchDialogView({
    dialog: landcyclingDialog,
    eyebrowEl: landcyclingEyebrow,
    titleEl: landcyclingTitle,
    statusEl: landcyclingStatus,
    filterInput: landcyclingFilter,
    cardsContainer: landcyclingCards,
    failButton: landcyclingFailButton,
    declineButton: landcyclingDeclineButton,
    ownedSeat,
    cardPreview,
    galleryContext,
  })

  function renderInspectionCards(): void {
    renderTopDeckInspectionCards({
      inspection: pendingInspection,
      container: inspectionCards,
      isResolving: isResolvingInspection,
      onChoosePlacement: chooseInspectionPlacement,
      cardPreview,
      galleryContext,
    })
  }

  function renderLandcyclingCards(): void {
    searchDialogView.renderLandcyclingCards(
      pendingLandcycling,
      isResolvingLandcycling,
      (cardId) => resolveLandcyclingChoice(cardId),
    )
  }

  function resolveSearchInspectionPick(chosenOriginalIndex: number | null): void {
    const inspection = pendingInspection
    if (!inspection || isResolvingInspection || !socket.connected) return
    const winPlacement: InspectionPlacement = inspection.mode === 'chooseToHand' ? 'hand' : 'top'
    const placements: InspectionPlacement[] = inspection.cards.map((_, idx) =>
      idx === chosenOriginalIndex ? winPlacement : 'bottom')
    const choiceOrder = [
      ...(chosenOriginalIndex !== null ? [chosenOriginalIndex] : []),
      ...inspection.cards.map((_, idx) => idx).filter((idx) => idx !== chosenOriginalIndex),
    ]
    isResolvingInspection = true
    updateControls()
    void emitLibraryRequest('resolve-inspection', { placements, choiceOrder })
      .then((response) => {
        if (!response.ok) throw new Error(response.error ?? 'Unable to resolve the library choice.')
        pendingInspection = null
        isResolvingInspection = false
        landcyclingHideCtrl.clearHidden()
        if (landcyclingDialog.open) landcyclingDialog.close()
        updateControls()
      })
      .catch((error: unknown) => {
        isResolvingInspection = false
        landcyclingStatus.textContent = error instanceof Error ? error.message : 'Unable to resolve the library choice.'
        updateControls()
      })
  }

  function renderSearchInspectionDialog(inspection: PendingInspection): void {
    searchDialogView.renderSearchInspectionDialog(
      inspection,
      isResolvingInspection,
      (originalIndex) => resolveSearchInspectionPick(originalIndex),
    )
  }

  function resolveLandcyclingChoice(cardId: string | null, declineSearch = false): void {
    if (!pendingLandcycling || isResolvingLandcycling || !socket.connected) return
    isResolvingLandcycling = true
    landcyclingStatus.textContent = pendingLandcycling.choiceKind === 'behold'
      ? declineSearch ? 'Declining to behold...' : 'Beholding an Elf...'
      : declineSearch
        ? 'Leaving your library unchanged...'
        : cardId ? 'Revealing your choice and shuffling your library...'
          : 'Failing to find and shuffling your library...'
    renderLandcyclingCards()
    socket.timeout(5000).emit('resolve-landcycling', { cardId, declineSearch }, (error: Error | null, response: ServerResponse) => {
      if (error || !response.ok) {
        isResolvingLandcycling = false
        landcyclingStatus.textContent = error
          ? 'The table server did not respond.'
          : response.error ?? 'Unable to resolve the library choice.'
        renderLandcyclingCards()
        return
      }
      isResolvingLandcycling = false
      if (response.moreChoices) {
        updateControls()
        renderLandcyclingCards()
        return
      }
      pendingLandcycling = null
      searchDialogView.clearFilter()
      landcyclingHideCtrl.clearHidden()
      landcyclingDialog.close()
    })
  }

  function updateControls(): void {
    const seat = ownedSeat()
    pendingLandcycling = seat?.pendingLandcycling ?? null
    const hasPendingEffectChoice = effectDecisionDialog.syncFromSeat(seat)
    if (seat?.pendingInspection) {
      const serverInspection = seat.pendingInspection
      const currentInspection = pendingInspection
      const sameInspection = currentInspection !== null
        && currentInspection.mode === serverInspection.mode
        && currentInspection.cards.length === serverInspection.cards.length
        && currentInspection.cards.every((card, index) =>
          card.cardName === serverInspection.cards[index]?.cardName)
      pendingInspection = sameInspection && currentInspection
        ? {
          ...serverInspection,
          placements: currentInspection.placements,
          choiceOrder: currentInspection.choiceOrder,
        }
        : serverInspection
    } else if (pendingInspection?.serverDriven) pendingInspection = null

    const readOnly = isTableReadOnly()
    const hasPendingLibraryChoice = hasPendingEffectChoice || Boolean(pendingLandcycling)
    const canAct = !readOnly && socket.connected && Boolean(seat) && !pendingInspection && !hasPendingLibraryChoice
    const availableCards = (seat?.deckCount ?? 0) + (seat?.handCount ?? 0)
    const gameStarted = getTurnState().gameStarted === true
    const mulliganWindowOpen = getTurnState().mulliganWindowOpen === true && gameStarted
    const rulesEnabled = getTurnState().rulesEnabled === true
    const openingHandLockedIn = seat?.openingHandLockedIn === true
    const mulliganDisabledReason = !socket.connected ? 'Reconnect to the table before taking a mulligan.'
      : !seat ? 'Take a seat before taking a mulligan.'
        : pendingInspection || hasPendingLibraryChoice ? 'Resolve your current library choice first.'
          : !gameStarted ? 'Click Start game before taking a mulligan.'
            : !mulliganWindowOpen ? 'The mulligan window is available only before the first turn begins.'
              : openingHandLockedIn ? 'You have already locked in your opening hand.'
                : seat.battlefieldCards.length > 0 ? 'Move all cards off your battlefield before taking a mulligan.'
                  : availableCards < 7 ? 'You need at least 7 cards in your hand and library to mulligan.' : ''
    const lockInDisabledReason = !socket.connected ? 'Reconnect to the table before locking in your opening hand.'
      : !seat ? 'Take a seat before locking in your opening hand.'
        : pendingInspection || hasPendingLibraryChoice ? 'Resolve your current library choice first.'
          : !gameStarted ? 'Click Start game before locking in your opening hand.'
            : !mulliganWindowOpen ? 'The mulligan window has closed.'
              : openingHandLockedIn ? 'You have already locked in your opening hand.' : ''

    libraryActionButtons.forEach((button) => {
      const action = button.dataset.libraryAction
      if (action === 'shuffle') {
        button.hidden = rulesEnabled
        button.disabled = !canAct
        button.removeAttribute('title')
      } else if (action === 'mulligan') {
        button.hidden = !mulliganWindowOpen
        button.disabled = !canAct || !mulliganWindowOpen || openingHandLockedIn || availableCards < 7
          || Boolean(seat?.battlefieldCards.length)
        button.title = mulliganDisabledReason
      } else if (action === 'lock-in') {
        button.hidden = !mulliganWindowOpen
        button.disabled = !canAct || !mulliganWindowOpen || openingHandLockedIn
        button.textContent = openingHandLockedIn && mulliganWindowOpen ? 'Locked In' : 'Keep / Lock In'
        button.title = lockInDisabledReason
      } else if (action === 'serum-powder') {
        const hasSerumPowder = seat?.canSerumPowderMulligan === true
        button.hidden = !mulliganWindowOpen || !hasSerumPowder
        button.disabled = !canAct || !hasSerumPowder || !mulliganWindowOpen || openingHandLockedIn
          || Boolean(seat?.battlefieldCards.length)
        button.title = !hasSerumPowder ? 'Serum Powder must be in your hand.'
          : !canAct && socket.connected && seat
            ? 'Resolve your current library choice first.'
            : !mulliganWindowOpen
              ? 'Serum Powder can only be used before the first turn begins.'
              : openingHandLockedIn
                ? 'You have already locked in your opening hand.'
                : Boolean(seat?.battlefieldCards.length)
                  ? 'Move all cards off your battlefield before using Serum Powder.'
                  : ''
      } else {
        button.hidden = rulesEnabled
        button.disabled = !canAct || !seat?.deckCount
        button.removeAttribute('title')
      }
    })
    untapButton.hidden = rulesEnabled
    untapButton.disabled = readOnly || !socket.connected || !seat
      || !seat.battlefieldCards.some((card) => (card.rotation ?? 0) !== 0)
    if (quickActionsRow) {
      quickActionsRow.hidden = (rulesEnabled && !mulliganWindowOpen)
      quickActionsRow.setAttribute('aria-disabled', String(readOnly))
      if (readOnly) {
        quickActionsRow.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => { btn.disabled = true })
      }
    }

    if (!socket.connected || !seat) {
      pendingInspection = null
      pendingLandcycling = null
      effectDecisionDialog.reset()
      isResolvingLandcycling = false
      landcyclingHideCtrl.clearHidden()
      if (landcyclingDialog.open) landcyclingDialog.close()
      isInspectingMore = false
      isResolvingInspection = false
      closeInspectionContainer()
      renderInspectionCards()
      deckActionStatus.dataset.state = 'idle'
      deckActionStatus.textContent = socket.connected ? 'Take a seat to use library actions.' : 'Reconnecting to the table...'
      return
    }

    const searchInspection = !pendingLandcycling && isSearchStyleInspection(pendingInspection)
      ? pendingInspection
      : null

    if (pendingLandcycling) {
      effectDecisionDialog.closeDiscoverDialog()
      landcyclingTitle.textContent = pendingLandcycling.keyword
        && pendingLandcycling.keyword !== pendingLandcycling.sourceCardName
        ? `${pendingLandcycling.sourceCardName}'s ${pendingLandcycling.keyword}`
        : pendingLandcycling.sourceCardName
      if (pendingLandcycling.choiceKind === 'behold') {
        landcyclingStatus.textContent = 'You may choose an Elf you control or reveal an Elf card from your hand to untap the searched land.'
      } else {
        const rawFilterLabel = (pendingLandcycling.landType ?? 'card').trim()
        const filterNoun = /\bcards?\b$/i.test(rawFilterLabel) ? rawFilterLabel : `${rawFilterLabel} card`
        const defaultArticleLabel = `${/^[aeiou]/i.test(filterNoun) ? 'an' : 'a'} ${filterNoun}`
        const searchDescription = pendingLandcycling.searchKind === 'mana-value'
          ? `a card with mana value ${pendingLandcycling.landType}`
          : pendingLandcycling.searchKind === 'creature-mana-value'
            ? `a creature with mana value ${pendingLandcycling.landType}`
            : pendingLandcycling.searchKind === 'artifact-mana-value'
              ? `an artifact with mana value ${pendingLandcycling.searchValue?.replace('|', ' or ')}`
              // LS1: the label names the card ("basic Plains", "Dragon creature", "enchantment card", or "card").
              : defaultArticleLabel
        const destinationDescription = pendingLandcycling.destination === 'battlefieldTapped'
          ? 'put onto the battlefield tapped'
          : pendingLandcycling.destination === 'battlefield'
            ? 'put onto the battlefield'
            : pendingLandcycling.destination === 'libraryTop'
              ? 'put on top of your library'
              : pendingLandcycling.destination === 'exileLinked'
                ? 'exile with the source Equipment'
                : pendingLandcycling.destination === 'graveyard'
                  ? 'put into your graveyard'
                  : 'reveal and put into your hand'
        landcyclingStatus.textContent = `Choose ${searchDescription} to ${destinationDescription}, then shuffle.`
      }
      renderLandcyclingCards()
      if (!landcyclingDialog.open && !landcyclingHideCtrl.isTemporarilyHidden()) {
        landcyclingHideCtrl.supersedeOthers()
        landcyclingDialog.showModal()
      }
    } else if (searchInspection) {
      effectDecisionDialog.closeDiscoverDialog()
      closeInspectionContainer()
      renderSearchInspectionDialog(searchInspection)
      if (!landcyclingDialog.open && !landcyclingHideCtrl.isTemporarilyHidden()) {
        landcyclingHideCtrl.supersedeOthers()
        landcyclingDialog.showModal()
      }
    } else {
      landcyclingHideCtrl.clearHidden()
      if (landcyclingDialog.open) {
        searchDialogView.clearFilter()
        landcyclingDialog.close()
        renderLandcyclingCards()
      }
    }

    effectDecisionDialog.renderDialogs()

    if (pendingInspection && !searchInspection) {
      deckActionStatus.dataset.state = 'idle'
      const modeLabel = pendingInspection.mode === 'scry'
        ? 'Scry' : pendingInspection.mode === 'surveil'
          ? 'Surveil' : pendingInspection.mode === 'reorder' ? 'Reorder'
            : pendingInspection.mode === 'fertileThicket' ? 'Fertile Thicket'
              : pendingInspection.mode === 'planarAtlas' ? 'Planar Atlas'
                : pendingInspection.mode === 'aladdinsLamp' ? "Aladdin's Lamp"
                  : pendingInspection.mode === 'gatheringStone' ? 'Gathering Stone'
                    : pendingInspection.mode === 'chooseToHand' ? 'Library selection' : 'Explore'
      if (inspectionTitle) inspectionTitle.textContent = `${modeLabel} ${pendingInspection.cards.length}`
      deckActionStatus.textContent = `${modeLabel} ${pendingInspection.cards.length}: choose where each card goes.`
      inspectionPrompt.textContent = pendingInspection.mode === 'fertileThicket'
        ? 'Choose a basic land to reveal and put on top first, or put all cards on the bottom.'
        : pendingInspection.mode === 'planarAtlas'
          ? 'Choose up to one land card to reveal and put on top; the rest will be randomized on the bottom.'
          : pendingInspection.mode === 'aladdinsLamp'
            ? 'Choose exactly one card to draw. The rest will be randomized on the bottom.'
            : pendingInspection.mode === 'gatheringStone'
              ? 'Look at the top card. You may put it into your graveyard.'
              : `${modeLabel} ${pendingInspection.cards.length}: choose where each card goes.`
      renderInspectionCards()
      const hasChosenPlacement = pendingInspection.placements.some((placement) => placement !== null)
      inspectionMoreButton.textContent = `${modeLabel} one more`
      inspectionMoreButton.hidden = (pendingInspection.mode !== 'scry' && pendingInspection.mode !== 'surveil')
        || pendingInspection.serverDriven === true
        || pendingInspection.cards.length >= seat.deckCount
        || hasChosenPlacement
      inspectionMoreButton.disabled = !socket.connected || isInspectingMore || isResolvingInspection
      openInspectionContainer()
      return
    }

    closeInspectionContainer()
    renderInspectionCards()
    if (getTurnState().pregameStatus?.active === true && deckActionStatus.dataset.state === 'idle') {
      deckActionStatus.textContent = 'Resolving pregame actions...'
    } else if (seat.openingHandLockedIn === true && mulliganWindowOpen && deckActionStatus.dataset.state === 'idle') {
      deckActionStatus.textContent = 'Opening hand locked in. Waiting for other players...'
    } else if (seat.deckCount === 0 && seat.handCount >= 7) {
      deckActionStatus.dataset.state = 'idle'
      deckActionStatus.textContent = 'Mulligan is available to shuffle your hand and draw 7.'
    } else if (seat.deckCount === 0) {
      deckActionStatus.dataset.state = 'idle'
      deckActionStatus.textContent = 'Your library is empty.'
    } else if (deckActionStatus.dataset.state === 'idle') {
      deckActionStatus.textContent = 'Actions apply to your library only.'
    }
  }

  function emitLibraryRequest(eventName: 'draw-card' | 'draw-bottom-card' | 'mill-card' | 'inspect-top-card' | 'inspect-one-more' | 'resolve-inspection' | 'shuffle-library' | 'mulligan' | 'lock-in-opening-hand' | 'serum-powder-mulligan' | 'untap-battlefield', argument?: string | InspectionResolution): Promise<ServerResponse> {
    return new Promise((resolve, reject) => {
      const acknowledge = (error: Error | null, response: ServerResponse) => {
        if (error) reject(new Error('The table server did not respond.'))
        else resolve(response)
      }
      if (eventName === 'draw-bottom-card' || eventName === 'mill-card' || eventName === 'inspect-one-more' || eventName === 'shuffle-library' || eventName === 'mulligan' || eventName === 'lock-in-opening-hand' || eventName === 'serum-powder-mulligan' || eventName === 'untap-battlefield'
        || (eventName === 'draw-card' && argument === undefined)) {
        socket.timeout(5000).emit(eventName, acknowledge)
      } else if (eventName === 'resolve-inspection') {
        socket.timeout(5000).emit(eventName, argument as InspectionResolution, acknowledge)
      } else {
        socket.timeout(5000).emit(eventName, typeof argument === 'string' ? argument : '', acknowledge)
      }
    })
  }

  function drawBottom(seatId: number): void {
    if (!socket.connected || ownedSeat()?.id !== seatId || isTableReadOnly()) return
    deckActionStatus.dataset.state = 'loading'
    deckActionStatus.textContent = 'Drawing from the bottom...'
    void emitLibraryRequest('draw-bottom-card')
      .then((response) => {
        if (!response.ok) throw new Error(response.error ?? 'The library action failed.')
        deckActionStatus.dataset.state = 'success'
        deckActionStatus.textContent = 'Drew 1 card from the bottom.'
      })
      .catch((error: unknown) => {
        deckActionStatus.dataset.state = 'error'
        deckActionStatus.textContent = error instanceof Error ? error.message : 'The library action failed.'
      })
  }

  landcyclingDialog.addEventListener('close', () => cardPreview?.clearWithin(landcyclingCards))
  landcyclingFailButton.addEventListener('click', () => {
    if (!pendingLandcycling && isSearchStyleInspection(pendingInspection)) {
      resolveSearchInspectionPick(null)
      return
    }
    resolveLandcyclingChoice(null)
  })
  landcyclingDeclineButton.addEventListener('click', () => resolveLandcyclingChoice(null, true))
  landcyclingDialog.addEventListener('cancel', (event) => {
    if (pendingLandcycling || isSearchStyleInspection(pendingInspection)) event.preventDefault()
  })
  inspectionChoice.addEventListener('cancel', (event) => {
    if (pendingInspection) event.preventDefault()
  })

  libraryActionButtons.forEach((button) => {
    button.addEventListener('click', () => {
      if (isTableReadOnly()) return
      const action = button.dataset.libraryAction
      if (action !== 'draw' && action !== 'mill' && action !== 'scry' && action !== 'surveil' && action !== 'shuffle' && action !== 'mulligan' && action !== 'lock-in' && action !== 'serum-powder') return
      if (!ownedSeat()) {
        deckActionStatus.dataset.state = 'error'
        deckActionStatus.textContent = 'Take a seat before using library actions.'
        return
      }

      const eventName = action === 'draw' ? 'draw-card'
        : action === 'mill' ? 'mill-card'
          : action === 'shuffle' ? 'shuffle-library'
            : action === 'mulligan' ? 'mulligan'
              : action === 'lock-in' ? 'lock-in-opening-hand'
                : action === 'serum-powder' ? 'serum-powder-mulligan' : 'inspect-top-card'
      deckActionStatus.dataset.state = 'loading'
      deckActionStatus.textContent = action === 'draw' ? 'Drawing...'
        : action === 'mill' ? 'Milling...'
          : action === 'shuffle' ? 'Shuffling your library...'
            : action === 'mulligan' ? 'Shuffling your hand into your library...'
              : action === 'lock-in' ? 'Locking in your opening hand...'
                : action === 'serum-powder' ? 'Exiling your hand and drawing that many cards...'
                  : `${action === 'scry' ? 'Scrying' : 'Surveilling'}...`

      void emitLibraryRequest(eventName, action === 'scry' || action === 'surveil' ? action : undefined)
        .then((response) => {
          if (!response.ok) throw new Error(response.error ?? 'The library action failed.')
          if (action === 'scry' || action === 'surveil') {
            if (response.mode !== action || !response.cardName || !response.imageUrl) throw new Error('The server returned an invalid top card.')
            pendingInspection = {
              mode: response.mode,
              cards: [{ cardName: response.cardName, imageUrl: response.imageUrl }],
              placements: [null],
              choiceOrder: [],
            }
            updateControls()
          } else {
            deckActionStatus.dataset.state = 'success'
            deckActionStatus.textContent = action === 'draw' ? 'Drew 1 card.'
              : action === 'mill' ? 'Milled 1 card to your graveyard.'
                : action === 'shuffle' ? 'Shuffled your library.'
                  : action === 'lock-in'
                    ? response.allLockedIn
                      ? response.waitingForChoice
                        ? 'All opening hands locked in. Resolving pregame actions...'
                        : 'All opening hands locked in. Turn 1 begins.'
                      : 'Opening hand locked in. Waiting for other players...'
                    : action === 'serum-powder' ? 'Serum Powder complete.'
                      : 'Mulligan complete. Drew 7 cards.'
          }
        })
        .catch((error: unknown) => {
          deckActionStatus.dataset.state = 'error'
          deckActionStatus.textContent = error instanceof Error ? error.message : 'The library action failed.'
        })
    })
  })

  untapButton.addEventListener('click', () => {
    if (isTableReadOnly()) return
    if (!ownedSeat()) {
      deckActionStatus.dataset.state = 'error'
      deckActionStatus.textContent = 'Take a seat before untapping your battlefield.'
      return
    }

    deckActionStatus.dataset.state = 'loading'
    deckActionStatus.textContent = 'Untapping your battlefield...'
    void emitLibraryRequest('untap-battlefield')
      .then((response) => {
        if (!response.ok) throw new Error(response.error ?? 'Unable to untap your battlefield.')
        deckActionStatus.dataset.state = 'success'
        deckActionStatus.textContent = 'Untapped your battlefield.'
      })
      .catch((error: unknown) => {
        deckActionStatus.dataset.state = 'error'
        deckActionStatus.textContent = error instanceof Error ? error.message : 'Unable to untap your battlefield.'
      })
  })

  inspectionMoreButton.addEventListener('click', () => {
    const inspection = pendingInspection
    const seat = ownedSeat()
    if (!inspection || !seat || isInspectingMore || inspection.placements.some((placement) => placement !== null)
      || inspection.cards.length >= seat.deckCount) return

    isInspectingMore = true
    inspectionMoreButton.disabled = true
    deckActionStatus.dataset.state = 'loading'
    deckActionStatus.textContent = `${inspection.mode === 'scry' ? 'Scrying' : 'Surveilling'} one more card...`
    void emitLibraryRequest('inspect-one-more')
      .then((response) => {
        if (!response.ok || response.mode !== inspection.mode || !response.cardName || !response.imageUrl) {
          throw new Error(response.error ?? 'The server returned an invalid top card.')
        }
        inspection.cards.push({ cardName: response.cardName, imageUrl: response.imageUrl })
        inspection.placements.push(null)
        isInspectingMore = false
        updateControls()
      })
      .catch((error: unknown) => {
        isInspectingMore = false
        inspectionMoreButton.disabled = false
        deckActionStatus.dataset.state = 'error'
        deckActionStatus.textContent = error instanceof Error ? error.message : 'Unable to inspect one more card.'
      })
  })

  function chooseInspectionPlacement(index: number, placement: InspectionPlacement): void {
    const inspection = pendingInspection
    if (!inspection || isResolvingInspection || inspection.placements[index] !== null) return

    inspection.placements[index] = placement
    inspection.choiceOrder.push(index)
    if (inspection.placements.some((item) => item === null)) {
      updateControls()
      return
    }

    isResolvingInspection = true
    updateControls()
    deckActionStatus.dataset.state = 'loading'
    deckActionStatus.textContent = 'Applying card choices...'
    const resolution: InspectionResolution = {
      placements: inspection.placements as InspectionPlacement[],
      choiceOrder: [...inspection.choiceOrder],
    }
    void emitLibraryRequest('resolve-inspection', resolution)
      .then((response) => {
        if (!response.ok) throw new Error(response.error ?? 'Unable to resolve the inspected cards.')
        pendingInspection = null
        isResolvingInspection = false
        deckActionStatus.dataset.state = 'success'
        const modeLabel = inspection.mode === 'reorder' ? 'Reordering'
          : inspection.mode === 'scry' ? 'Scry' : inspection.mode === 'surveil' ? 'Surveil'
            : inspection.mode === 'fertileThicket' ? 'Fertile Thicket'
              : inspection.mode === 'planarAtlas' ? 'Planar Atlas'
                : inspection.mode === 'aladdinsLamp' ? "Aladdin's Lamp"
                  : inspection.mode === 'gatheringStone' ? 'Gathering Stone'
                    : inspection.mode === 'chooseToHand' ? 'Library selection' : 'Explore'
        deckActionStatus.textContent = `${modeLabel} ${inspection.cards.length} complete.`
        updateControls()
      })
      .catch((error: unknown) => {
        isResolvingInspection = false
        inspection.placements[index] = null
        inspection.choiceOrder = inspection.choiceOrder.filter((choiceIndex) => choiceIndex !== index)
        updateControls()
        deckActionStatus.dataset.state = 'error'
        deckActionStatus.textContent = error instanceof Error ? error.message : 'Unable to resolve the inspected cards.'
      })
  }

  return {
    updateControls,
    startDiscover: effectDecisionDialog.startDiscover,
    startCascade: effectDecisionDialog.startCascade,
    drawBottom,
  }
}
