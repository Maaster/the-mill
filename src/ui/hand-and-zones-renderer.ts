import {
  manaColors,
  type HandCard,
  type SeatSnapshot,
  type ServerResponse,
} from '../models.ts'
import { players } from '../app-shell.ts'
import type { socket as SocketInstance } from '../services/socket.ts'
import type { TableStore } from '../state/table-store.ts'
import { getSeatDisplayName } from '../state/table-store.ts'
import { buildCardInspectData } from './card-inspect.ts'
import type { createCardPreview } from './card-preview.ts'
import type { PromptDialog } from './prompt-dialog.ts'
import { renderOpponentHandFan, renderPlayerSwitcher } from './table-hud.ts'
import {
  renderPlanechaseAndSubgameHud,
  renderSeatSupplementalHud,
} from './supplemental-zones-renderer.ts'
import { resolveVisibleSeats } from './table-view-model.ts'
import { manaCostText } from '../../shared/mana-cost.ts'
import type { CardContextMenuOptions } from '../features/card-context-menu.ts'

type CardPreview = ReturnType<typeof createCardPreview>

export type HandAndZonesRendererDeps = {
  socket: typeof SocketInstance
  store: TableStore
  cardPreview: CardPreview
  promptDialog: PromptDialog
  opponentHandFan: HTMLElement
  playerSwitcher: HTMLElement
  toggleHandTrayButton: HTMLButtonElement
  playerHandTray: HTMLElement
  playerHandCount: HTMLElement
  playerHandCards: HTMLDivElement
  resetBoardButton: HTMLButtonElement
  toolsDrawer: HTMLElement
  setToolsDrawerOpen: (open: boolean) => void
  setCardDragImage: (event: DragEvent, element: HTMLElement) => void
  openCardContextMenu: (
    event: MouseEvent,
    trigger: HTMLElement,
    cardId?: string,
    options?: CardContextMenuOptions,
  ) => void
  playLand: (cardId: string, options?: Record<string, unknown>, sourceZone?: 'hand' | 'libraryTop' | 'sideboard') => void
  openRulesCastDialog: (card: HandCard, sourceZone?: 'hand' | 'commander' | 'libraryTop' | 'sideboard') => void
  activateKeywordAbility: (cardId: string, keyword: 'plot') => void
  drawSupplementalCard: (pile: 'attraction' | 'contraption') => void
  claimOrLeaveSeat: (seatId: number) => void
  openAiSeatDialog: (seatId?: number) => Promise<void>
  removeAiSeat: (seatId: number) => void
  adjustSeatLife: (seatId: number, delta: number) => void
  showTableNotice: (message: string, state?: 'error' | 'success') => void
}

function bindSteppedCounter(
  button: HTMLButtonElement,
  step: 1 | 2,
  onAdjust: (delta: number) => void,
): void {
  button.addEventListener('click', () => onAdjust(step))
  button.addEventListener('contextmenu', (event) => {
    event.preventDefault()
    onAdjust(-step)
  })
  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      onAdjust(step)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      onAdjust(-step)
    }
  })
}

export function createHandAndZonesRenderer(deps: HandAndZonesRendererDeps) {
  const {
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
    setCardDragImage,
    openCardContextMenu,
    playLand,
    openRulesCastDialog,
    activateKeywordAbility,
    drawSupplementalCard,
    claimOrLeaveSeat,
    openAiSeatDialog,
    removeAiSeat,
    adjustSeatLife,
    showTableNotice,
  } = deps

  function applyTwoPlayerFocusView(): void {
    const tableSeats = store.getSeats()
    if (tableSeats.length === 0) return
    const turnState = store.getTurnState()
    const resolved = resolveVisibleSeats(
      tableSeats,
      players,
      turnState,
      store.getSelectedOpponentSeatId(),
      store.getSpectatorBottomSeatId(),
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
    renderOpponentHandFan(opponentHandFan, opponentSeat)
    const isReadOnly = store.isTableReadOnly()
    renderPlayerSwitcher(playerSwitcher, resolved.switcherSeats, {
      connected: socket.connected,
      hasOwnedSeat: Boolean(store.ownedSeat()),
      isSpectator: resolved.isSpectator,
      gameStarted: (turnState.gameStarted === true || (turnState.rulesEnabled === true && turnState.turnNumber > 0))
        && turnState.gameOver !== true,
      callbacks: {
        onSelectOpponent: (seatId) => {
          store.setSelectedOpponentSeatId(seatId)
          applyTwoPlayerFocusView()
        },
        onSelectSpectatorBottom: (seatId) => {
          store.setSpectatorBottomSeatId(seatId)
          applyTwoPlayerFocusView()
        },
        onClaimOrLeaveSeat: claimOrLeaveSeat,
        onAddAiSeat: isReadOnly ? undefined : (seatId) => { void openAiSeatDialog(seatId) },
        onRemoveAiSeat: isReadOnly ? undefined : removeAiSeat,
        onAdjustLife: adjustSeatLife,
        onOpenSeatDetails: () => setToolsDrawerOpen(Boolean(toolsDrawer.hidden)),
      },
    })
  }

  function renderHand(seat: SeatSnapshot | undefined): void {
    const turnState = store.getTurnState()
    playerHandTray.hidden = !seat
    playerHandTray.classList.toggle('is-collapsed', store.isHandTrayCollapsed())
    toggleHandTrayButton.hidden = !seat
    const hand = seat?.handCards ?? []
    playerHandCount.textContent = `${hand.length} ${hand.length === 1 ? 'card' : 'cards'}`
    cardPreview.clearWithin(playerHandCards)
    const handMid = (hand.length - 1) / 2
    playerHandCards.replaceChildren(...hand.map((card, index) => {
      const image = document.createElement('img')
      const offset = index - handMid
      const angle = Math.max(-14, Math.min(14, offset * (hand.length > 7 ? 2.2 : 3.4)))
      const lift = Math.min(26, Math.abs(offset) * Math.abs(offset) * (hand.length > 7 ? 0.55 : 1.15))
      image.style.setProperty('--fan-angle', `${angle.toFixed(1)}deg`)
      image.style.setProperty('--fan-lift', `${lift.toFixed(1)}px`)
      const imageUrl = card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl
      const imageName = card.isTransformed ? `${card.name} (transformed)` : card.name
      const hasIntensity = card.keywords?.some((keyword) =>
        keyword.toLocaleLowerCase('en') === 'intensity')
        || Number.isSafeInteger(card.intensity)
        || Number.isSafeInteger(card.startingIntensity)
      const accessibleImageName = hasIntensity
        ? `${imageName} (Intensity ${card.intensity ?? card.startingIntensity ?? 0})`
        : imageName
      image.src = imageUrl
      image.alt = accessibleImageName
      image.title = accessibleImageName
      image.loading = 'lazy'
      image.draggable = Boolean(seat?.isMine) && socket.connected
      image.dataset.handCardId = card.id
      const hasPriority = seat?.isMine === true
        && turnState.rulesEnabled === true
        && turnState.prioritySeatId === seat.id
      const sorceryWindow = seat?.isMine === true
        && turnState.activeSeatId === seat.id
        && ['precombatMain', 'postcombatMain'].includes(turnState.step ?? '')
        && (turnState.stack ?? []).length === 0
      const landPlayLimit = seat?.unlimitedLandPlays === true
        ? Number.POSITIVE_INFINITY
        : 1 + (turnState.additionalLandPlaysThisTurn ?? 0) + (seat?.additionalLandPlays ?? 0)
      const landPlaysUsed = turnState.landPlaysThisTurn
        ?? (turnState.landPlayUsedThisTurn === true ? 1 : 0)
      const canPlayLand = Boolean(card.landRulesSupported || card.landManaOptions?.length)
        && hasPriority
        && sorceryWindow
        && landPlaysUsed < landPlayLimit
      const canBeginWithGemstone = card.landEntryChoice?.kind === 'gemstoneCavernsOpeningHand'
        && seat?.isMine === true
        && turnState.turnNumber === 1
        && turnState.activeSeatId !== seat.id
        && turnState.gemstoneCavernsOpeningWindowOpen === true
        && (seat.handCards ?? []).some((handCard) => handCard.id !== card.id)
      const requiresSorceryWindow = card.rulesSpell?.speed === 'sorcery'
        && card.rulesSpell.flash !== true
        // KC5: castable at instant speed for {N} more.
        && card.rulesSpell.flashCost === undefined
      const canCast = Boolean(card.rulesSpell)
        && hasPriority
        && (!requiresSorceryWindow || sorceryWindow)
      if (card.landRulesSupported && turnState.rulesEnabled) {
        image.title = canBeginWithGemstone
          ? `Begin the game with ${card.name}`
          : canPlayLand
            ? `Play ${card.name}`
            : landPlaysUsed >= landPlayLimit
              ? `${imageName} — your land plays for this turn are used.`
              : `${imageName} — play during your main phase with priority and an empty stack.`
      }
      if (card.rulesSpell && !canCast) {
        image.title = requiresSorceryWindow
          ? `${imageName} — cast only during your main phase with priority and an empty stack.`
          : `${imageName} — cast when you have priority.`
      }
      if (canPlayLand || canBeginWithGemstone) {
        image.classList.add('is-rules-castable')
        image.tabIndex = 0
        image.setAttribute('role', 'button')
        image.setAttribute('aria-label', canBeginWithGemstone
          ? `Begin with ${card.name}`
          : `Play ${card.name}`)
        image.addEventListener('click', () => playLand(card.id))
        image.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          playLand(card.id)
        })
      } else if (canCast) {
        image.classList.add('is-rules-castable')
        image.tabIndex = 0
        image.setAttribute('role', 'button')
        image.setAttribute('aria-label', `Cast ${card.name}`)
        image.title = `Cast ${card.name}`
        image.addEventListener('click', () => openRulesCastDialog(card))
        image.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          openRulesCastDialog(card)
        })
      }
      image.addEventListener('dragstart', (event) => {
        setCardDragImage(event, image)
        event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: 'hand', id: card.id }))
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
      })
      image.addEventListener('contextmenu', (event) => openCardContextMenu(event, image, card.id, {
        isTransformed: Boolean(card.isTransformed),
        showTransform: Boolean(card.backImageUrl),
        showSort: true,
      }))
      image.addEventListener('dragend', () => image.classList.remove('is-reorder-target'))
      cardPreview.attach(
        image,
        imageUrl,
        imageName,
        () => buildCardInspectData(card, store.getSeats(), store.getTurnState(), getSeatDisplayName, seat ? `Hand · ${getSeatDisplayName(seat)}` : 'Hand'),
      )
      return image
    }))
    cardPreview.refresh()
  }

  function renderCommandZones(seat: SeatSnapshot): void {
    const turnState = store.getTurnState()
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    const hasBothPartnerAndCompanion = Boolean(seat.partnerCommanderCard && seat.companionCard)
    const zones: {
      name: 'commander' | 'companion' | 'companion-extra'
      label: string
      counter?: 'commander' | 'partner'
      count?: number
      card: SeatSnapshot['commanderCard']
    }[] = [
      { name: 'commander', label: 'Commander', counter: 'commander', count: seat.commanderCount, card: seat.commanderCard },
      {
        name: 'companion',
        label: seat.partnerCommanderCard ? 'Partner Commander' : seat.companionCard ? 'Companion' : 'Partner Commander',
        counter: 'partner',
        count: seat.partnerCount,
        card: seat.partnerCommanderCard ?? seat.companionCard,
      },
      {
        name: 'companion-extra',
        label: 'Companion',
        card: hasBothPartnerAndCompanion ? seat.companionCard : null,
      },
    ]

    for (const zone of zones) {
      let slot = panel.querySelector<HTMLDivElement>(`[data-command-slot="${zone.name}-${seat.id}"]`)
      if (!slot && zone.name === 'companion-extra' && zone.card) {
        const strip = panel.querySelector<HTMLElement>('.command-zone-strip')
        if (strip) {
          const section = document.createElement('section')
          section.className = 'zone command-zone command-zone-companion-extra'
          section.dataset.commandZone = 'companion-extra'
          section.dataset.seatId = String(seat.id)
          section.setAttribute('aria-label', `${players[seat.id - 1].seat} Companion zone`)
          const heading = document.createElement('div')
          heading.className = 'command-zone-heading'
          const labelSpan = document.createElement('span')
          labelSpan.className = 'command-zone-label'
          labelSpan.textContent = 'Companion'
          heading.append(labelSpan)
          slot = document.createElement('div')
          slot.className = 'command-zone-slot'
          slot.dataset.commandSlot = `companion-extra-${seat.id}`
          section.append(heading, slot)
          strip.append(section)
        }
      }
      if (!slot) continue
      const zoneSection = slot.closest<HTMLElement>('.command-zone')
      const labelEl = zoneSection?.querySelector<HTMLElement>('.command-zone-label')
      if (labelEl) {
        labelEl.textContent = zone.label
      }
      if (zoneSection && zone.name === 'companion') {
        zoneSection.hidden = !zone.card && !seat.isMine
      } else if (zoneSection && zone.name === 'companion-extra') {
        zoneSection.hidden = !zone.card
      }
      if (zone.counter && zone.count !== undefined) {
        const counter = panel.querySelector<HTMLButtonElement>(`[data-command-counter="${zone.counter}-${seat.id}"]`)!
        counter.textContent = String(zone.count)
        counter.disabled = !socket.connected || !seat.isMine
        counter.setAttribute('aria-label', `${players[seat.id - 1].seat} ${zone.label} count: ${zone.count}`)
      }
      cardPreview.clearWithin(slot)
      slot.replaceChildren()
      if (!zone.card) {
        const empty = document.createElement('span')
        empty.className = 'command-zone-empty'
        empty.textContent = seat.isMine ? 'Drop card' : 'Empty'
        slot.append(empty)
        continue
      }

      const cardButton = document.createElement('button')
      cardButton.type = 'button'
      cardButton.className = 'command-zone-card'
      cardButton.draggable = socket.connected && seat.isMine && !turnState.rulesEnabled
      cardButton.title = turnState.rulesEnabled
        ? `${zone.card.name} (${zone.label} zone)`
        : `Drag ${zone.card.name} out of the ${zone.label} zone`
      cardButton.setAttribute('aria-label', `${zone.card.name}, ${zone.label} zone`)
      cardButton.dataset.commandCardId = zone.card.id
      cardButton.addEventListener('dragstart', (event) => {
        setCardDragImage(event, cardButton.querySelector('img') ?? cardButton)
        event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({
          source: zone.name === 'companion-extra' ? 'companion' : zone.name,
          id: zone.card!.id,
        }))
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
      })
      cardButton.addEventListener('contextmenu', (event) => openCardContextMenu(event, cardButton, zone.card!.id, {
        isTransformed: Boolean(zone.card!.isTransformed),
        showTransform: Boolean(zone.card!.backImageUrl),
      }))
      const isCommanderCard = zone.card === seat.commanderCard || zone.card === seat.partnerCommanderCard
      if (isCommanderCard && seat.isMine && turnState.rulesEnabled && zone.card.rulesSpell) {
        cardButton.title = `Click to cast ${zone.card.name} from the command zone`
        cardButton.addEventListener('click', () => openRulesCastDialog(zone.card!, 'commander'))
      }

      const image = document.createElement('img')
      image.src = zone.card.isTransformed && zone.card.backImageUrl ? zone.card.backImageUrl : zone.card.imageUrl
      image.alt = zone.card.name
      image.draggable = false
      cardButton.append(image)
      const commandCard = zone.card
      cardPreview.attach(
        cardButton,
        image.src,
        commandCard.name,
        () => buildCardInspectData(commandCard, store.getSeats(), store.getTurnState(), getSeatDisplayName, `${zone.label} Zone · ${getSeatDisplayName(seat)}`),
      )
      slot.append(cardButton)
    }
  }

  function renderSupplementalLibrary(seat: SeatSnapshot): void {
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    const zone = panel.querySelector<HTMLElement>(`[data-special-library-zone="${seat.id}"]`)!
    const stacks = panel.querySelector<HTMLDivElement>(`[data-supplemental-stacks="${seat.id}"]`)!
    const piles = [
      { key: 'attraction', label: 'Attraction', count: seat.attractionPileCount ?? seat.attractionPile?.length ?? 0 },
      { key: 'contraption', label: 'Contraption', count: seat.contraptionPileCount ?? seat.contraptionPile?.length ?? 0 },
    ] as const
    const populatedPiles = piles.filter((pile) => pile.count > 0)
    zone.hidden = populatedPiles.length === 0
    panel.querySelector<HTMLElement>('.utility-zones')!.classList.toggle('has-supplemental-library', populatedPiles.length > 0)
    panel.querySelector<HTMLElement>(`[data-special-deck-label="${seat.id}"]`)!.textContent = populatedPiles.length > 1
      ? populatedPiles.map((pile) => `${pile.label}s`).join(' & ')
      : `${populatedPiles[0]?.label ?? 'Extra'}s`
    panel.querySelector<HTMLElement>(`[data-special-deck-count="${seat.id}"]`)!.textContent = String(
      populatedPiles.reduce((total, pile) => total + pile.count, 0),
    )
    cardPreview.clearWithin(stacks)
    stacks.replaceChildren(...populatedPiles.map((pile) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'supplemental-library-pile'
      button.dataset.pileType = pile.key
      button.draggable = socket.connected && seat.isMine
      button.disabled = !socket.connected
      button.title = seat.isMine
        ? `${pile.label} deck: ${pile.count} cards. Drag to your hand to draw or to a battlefield to play. Right-click to search.`
        : `${pile.label} deck: ${pile.count} cards. Right-click to search.`
      button.setAttribute('aria-label', button.title)
      const stack = document.createElement('span')
      stack.className = 'deck-stack'
      stack.setAttribute('aria-hidden', 'true')
      stack.append(document.createElement('span'), document.createElement('span'), document.createElement('span'))
      button.append(stack)
      button.addEventListener('dragstart', (event) => {
        setCardDragImage(event, stack)
        event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: 'supplemental-pile', pile: pile.key }))
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
      })
      button.addEventListener('click', () => { if (seat.isMine) drawSupplementalCard(pile.key) })
      return button
    }))
  }

  function renderManaCounters(seat: SeatSnapshot): void {
    const turnState = store.getTurnState()
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    for (const color of [...manaColors, { id: 'colorless', label: 'Colorless' }] as const) {
      const value = seat.manaCounters[color.id]
      const button = panel.querySelector<HTMLButtonElement>(`[data-mana-counter="${color.id}-${seat.id}"]`)!
      button.querySelector<HTMLElement>(`[data-mana-value="${color.id}-${seat.id}"]`)!.textContent = String(value)
      button.disabled = !socket.connected || !seat.isMine
      button.setAttribute('aria-label', `${players[seat.id - 1].seat} ${color.label} mana: ${value}`)
      button.title = turnState.rulesEnabled
        ? `${color.label} mana pool: basic lands add mana automatically; left-click/Up to add manually, right-click/Down to subtract.`
        : `${color.label} mana: left-click or press Up to add 1; right-click or press Down to subtract.`
    }
  }

  function renderCommanderDamage(seat: SeatSnapshot): void {
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    panel.querySelectorAll<HTMLButtonElement>('[data-damage-target]').forEach((button) => {
      const sourceSeatId = Number(button.dataset.damageSource)
      const source = players[sourceSeatId - 1]
      const kind = button.dataset.damageKind === 'partner' ? 'partner' : 'commander'
      if (!source) return
      const damage = seat.commanderDamage?.[sourceSeatId]?.[kind] ?? 0
      panel.querySelector<HTMLElement>(`[data-damage-value="${seat.id}-${sourceSeatId}-${kind}"]`)!.textContent = String(damage)
      button.disabled = !socket.connected || !seat.isMine
      button.dataset.lethal = String(damage >= 21)
      button.setAttribute('aria-label', `${source.seat} ${kind} damage to ${getSeatDisplayName(seat)}: ${damage}. Left-click or press Up to add 1; right-click or press Down to subtract 1.`)
    })
  }

  function renderSeatHeaderAndUtilityZones(
    seat: SeatSnapshot,
    seats: SeatSnapshot[],
    mine: SeatSnapshot | undefined,
  ): void {
    const turnState = store.getTurnState()
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    const youTag = panel.querySelector<HTMLElement>(`[data-you-tag="${seat.id}"]`)!
    const eliminatedTag = panel.querySelector<HTMLElement>(`[data-eliminated-tag="${seat.id}"]`)!
    const seatButton = panel.querySelector<HTMLButtonElement>(`[data-seat-action="${seat.id}"]`)!
    const isConnected = socket.connected
    const libraryStack = panel.querySelector<HTMLElement>('[data-library-stack]')!
    const libraryTopButton = panel.querySelector<HTMLButtonElement>('[data-library-top-card]')!
    libraryStack.draggable = isConnected && seat.isMine && seat.deckCount > 0 && !turnState.rulesEnabled
    libraryStack.classList.toggle('is-empty', seat.deckCount === 0)
    const libraryTopCard = seat.libraryTopCard
    const canCastOrPlayFromTop = seat.canPlayTopCard === true
    // RV44: "You may plot nonland cards from the top of your library."
    const plotFromTop = libraryTopCard?.rulesKeywordAbilities?.plot
    libraryTopButton.hidden = !libraryTopCard
    libraryTopButton.textContent = libraryTopCard ? `Top: ${libraryTopCard.name}` : ''
    libraryTopButton.title = libraryTopCard
      ? `${libraryTopCard.name} is on top of your library. Click to play or cast it if permitted.`
      : ''
    libraryTopButton.disabled = !isConnected || !seat.isMine || !(canCastOrPlayFromTop || plotFromTop)
    libraryTopButton.onclick = () => {
      if (!libraryTopCard || !seat.isMine) return
      void (async () => {
        if (plotFromTop && await promptDialog.confirm(
          libraryTopCard.name,
          `Plot ${libraryTopCard.name} (${manaCostText(plotFromTop.manaCost)})?`,
          { confirmLabel: 'Plot', cancelLabel: canCastOrPlayFromTop ? 'Cast / Play instead' : 'Cancel', eyebrow: 'PLOT' },
        )) {
          activateKeywordAbility(libraryTopCard.id, 'plot')
          return
        }
        if (!canCastOrPlayFromTop) return
        if (/\bLand\b/i.test(libraryTopCard.type_line)) {
          playLand(libraryTopCard.id, {}, 'libraryTop')
        } else if (libraryTopCard.rulesSpell) {
          openRulesCastDialog(libraryTopCard, 'libraryTop')
        } else {
          showTableNotice(`${libraryTopCard.name} has no supported spell-casting definition.`)
        }
      })()
    }
    const gameOngoing = (turnState.gameStarted === true || (turnState.rulesEnabled === true && turnState.turnNumber > 0))
      && turnState.gameOver !== true
    const anySeatOccupied = seats.some((item) => item.occupied)
    resetBoardButton.disabled = !isConnected || ((anySeatOccupied || gameOngoing) && !mine)

    youTag.hidden = !seat.isMine
    const renameButton = panel.querySelector<HTMLButtonElement>(`[data-rename-seat="${seat.id}"]`)
    if (renameButton) {
      renameButton.hidden = !seat.isMine
      renameButton.disabled = !isConnected
    }
    eliminatedTag.hidden = !seat.isEliminated
    const seatPill = panel.querySelector<HTMLElement>(`[data-seat-pill="${seat.id}"]`)
    if (seatPill) seatPill.textContent = getSeatDisplayName(seat)
    panel.classList.toggle('is-occupied', seat.occupied)
    panel.classList.toggle('is-you', seat.isMine)
    panel.classList.toggle('is-eliminated', seat.isEliminated)
    panel.setAttribute('aria-label', `${seat.playerName ?? 'Open seat'}, ${players[seat.id - 1].seat}${seat.isEliminated ? ', eliminated' : ''}`)
    seatButton.dataset.state = seat.isMine ? 'mine' : seat.occupied ? 'occupied' : 'open'
    seatButton.textContent = seat.isMine ? 'Leave seat' : seat.occupied ? 'Taken' : gameOngoing ? 'In progress' : 'Take seat'
    seatButton.disabled = !isConnected || (!seat.isMine && (seat.occupied || Boolean(mine) || gameOngoing))
    document.querySelector(`[data-life-total="${seat.id}"]`)!.textContent = String(seat.lifeTotal)
    const speedValue = seat.speed ?? 0
    const speedDisplay = document.querySelector<HTMLElement>(`[data-speed="${seat.id}"]`)!
    speedDisplay.textContent = `Speed ${speedValue}`
    speedDisplay.setAttribute('aria-label', `Speed ${speedValue}`)
    for (const [selector, prefix, label, count] of [
      [`[data-poison-total="${seat.id}"]`, 'P', 'poison counters', seat.poisonCounters ?? 0],
      [`[data-energy-total="${seat.id}"]`, 'E', 'energy', seat.energyCounters ?? 0],
      [`[data-ticket-total="${seat.id}"]`, 'TK', 'ticket counters', seat.ticketCounters ?? 0],
    ] as const) {
      const el = document.querySelector<HTMLElement>(selector)!
      el.textContent = `${prefix} ${count}`
      el.setAttribute('aria-label', `${count} ${label}`)
      el.hidden = count === 0
    }
    renderSeatSupplementalHud(seat)
    document.querySelector<HTMLElement>(`[data-city-blessing="${seat.id}"]`)!.hidden = seat.hasCityBlessing !== true
    document.querySelector<HTMLElement>(`[data-enduring-story="${seat.id}"]`)!.hidden = seat.hasEnduringStory !== true
    document.querySelectorAll<HTMLButtonElement>(`[data-life-seat="${seat.id}"]`).forEach((button) => {
      button.disabled = !isConnected || !seat.isMine || seat.isEliminated
    })

    document.querySelector(`[data-deck-count="${seat.id}"]`)!.textContent = String(seat.deckCount)
    document.querySelector(`[data-hand-count="${seat.id}"]`)!.textContent = String(seat.handCount)
    document.querySelector(`[data-graveyard-count="${seat.id}"]`)!.textContent = String(seat.graveyardCount)
    document.querySelector(`[data-exile-count="${seat.id}"]`)!.textContent = String(seat.exileCount)
    for (const [zone, topCard] of [
      ['graveyard', seat.graveyardCards.at(-1)],
      ['exile', seat.exileCards.at(-1)],
    ] as const) {
      const preview = panel.querySelector<HTMLImageElement>(`[data-public-zone-preview="${zone}-${seat.id}"]`)
      if (preview) {
        preview.hidden = !topCard?.imageUrl
        if (topCard?.imageUrl) preview.src = topCard.imageUrl
        preview.closest('.rail-zone')?.classList.toggle('has-top-card', Boolean(topCard?.imageUrl))
      }
    }
    document.querySelector(`[data-phased-out-count="${seat.id}"]`)!.textContent =
      String(seat.phasedOutCards?.length ?? 0)
  }

  toggleHandTrayButton.addEventListener('click', () => {
    const collapsed = !store.isHandTrayCollapsed()
    store.setHandTrayCollapsed(collapsed)
    playerHandTray.classList.toggle('is-collapsed', collapsed)
    toggleHandTrayButton.setAttribute('aria-expanded', String(!collapsed))
    toggleHandTrayButton.textContent = collapsed ? 'Hand ▴' : 'Hand ▾'
  })

  document.querySelectorAll<HTMLButtonElement>('[data-life-adjust]').forEach((button) => {
    button.addEventListener('click', () => {
      adjustSeatLife(Number(button.dataset.lifeSeat), Number(button.dataset.lifeAdjust))
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-command-counter]').forEach((button) => {
    bindSteppedCounter(button, 2, (delta) => {
      const [zone, seatIdValue] = (button.dataset.commandCounter ?? '').split('-')
      const seat = store.getSeats().find((item) => item.id === Number(seatIdValue))
      if (!socket.connected || !seat?.isMine || (zone !== 'commander' && zone !== 'partner')) return
      socket.timeout(5000).emit('adjust-command-counter', { zone, delta }, (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to update that command counter.')
      })
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-mana-counter]').forEach((button) => {
    bindSteppedCounter(button, 1, (delta) => {
      const [colorId, seatIdValue] = (button.dataset.manaCounter ?? '').split('-')
      const color = colorId === 'colorless' ? 'colorless' : manaColors.find((entry) => entry.id === colorId)?.id
      const seat = store.getSeats().find((item) => item.id === Number(seatIdValue))
      if (!socket.connected || !seat?.isMine || !color) return
      socket.timeout(5000).emit('adjust-mana-counter', { color, delta }, (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to update that mana counter.')
      })
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-damage-target]').forEach((button) => {
    bindSteppedCounter(button, 1, (delta) => {
      const targetSeat = store.getSeats().find((seat) => seat.id === Number(button.dataset.damageTarget))
      if (!socket.connected || !targetSeat?.isMine) return
      const sourceSeatId = Number(button.dataset.damageSource)
      const source = button.dataset.damageKind
      socket.timeout(5000).emit('adjust-commander-damage', { sourceSeatId, source, delta }, (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to update that commander damage counter.')
      })
    })
  })

  function renderPlanechaseHud(): void {
    renderPlanechaseAndSubgameHud({
      turnState: store.getTurnState(),
      mine: store.ownedSeat(),
      isConnected: socket.connected,
      socket,
    })
  }

  return {
    applyTwoPlayerFocusView,
    renderHand,
    renderCommandZones,
    renderSupplementalLibrary,
    renderManaCounters,
    renderCommanderDamage,
    renderSeatHeaderAndUtilityZones,
    renderPlanechaseHud,
  }
}
