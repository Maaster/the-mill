import {
  manaColors,
  type CardContextMenuOptions,
  type HandCard,
  type SeatSnapshot,
  type ServerResponse,
} from '../models.ts'
import { players, sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { TableSocket } from '../services/socket.ts'
import { getSeatDisplayName, type TableStore } from '../state/table-store.ts'
import { buildCardInspectData } from '../domain/card-inspect-model.ts'
import type { createCardPreview } from './card-preview.ts'
import type { PromptDialog } from './prompt-dialog.ts'
import {
  renderPlanechaseAndSubgameHud,
  renderSeatSupplementalHud,
} from './supplemental-zones-renderer.ts'
import { manaCostText } from '../../shared/mana-cost.ts'

type CardPreview = ReturnType<typeof createCardPreview>

export type SeatZonesRendererDeps = {
  socket: TableSocket
  store: TableStore
  cardPreview: CardPreview
  promptDialog: PromptDialog
  resetBoardButton: HTMLButtonElement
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

export function createSeatZonesRenderer(deps: SeatZonesRendererDeps) {
  const {
    socket,
    store,
    cardPreview,
    promptDialog,
    resetBoardButton,
    setCardDragImage,
    openCardContextMenu,
    playLand,
    openRulesCastDialog,
    activateKeywordAbility,
    drawSupplementalCard,
    adjustSeatLife,
    showTableNotice,
  } = deps

  const isReadOnly = (): boolean => typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()

  function renderCommandZones(seat: SeatSnapshot): void {
    const turnState = store.getTurnState()
    const locked = isReadOnly()
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    const hasBothPartnerAndCompanion = Boolean(seat.partnerCommanderCard && seat.companionCard)
    const zones: {
      name: 'commander' | 'companion' | 'companion-extra'
      label: string
      counter?: 'commander' | 'partner'
      count?: number
      card: SeatSnapshot['commanderCard']
    }[] = [
      {
        name: 'commander',
        label: 'Commander',
        counter: 'commander',
        count: (seat.commanderCard?.id && seat.commanderCastCounts?.[seat.commanderCard.id] !== undefined)
          ? seat.commanderCastCounts[seat.commanderCard.id]
          : (seat.commanderCount ?? 0),
        card: seat.commanderCard,
      },
      {
        name: 'companion',
        label: seat.partnerCommanderCard ? 'Partner Commander' : seat.companionCard ? 'Companion' : 'Partner Commander',
        counter: 'partner',
        count: (seat.partnerCommanderCard?.id && seat.commanderCastCounts?.[seat.partnerCommanderCard.id] !== undefined)
          ? seat.commanderCastCounts[seat.partnerCommanderCard.id]
          : (seat.partnerCount ?? 0),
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
        counter.disabled = !socket.connected || locked || !seat.isMine
        counter.setAttribute('aria-label', `${players[seat.id - 1].seat} ${zone.label} count: ${zone.count}`)
      }
      cardPreview.clearWithin(slot)
      slot.replaceChildren()
      if (!zone.card) {
        const empty = document.createElement('span')
        empty.className = 'command-zone-empty'
        empty.textContent = seat.isMine && !locked ? 'Drop card' : 'Empty'
        slot.append(empty)
        continue
      }

      const cardButton = document.createElement('button')
      cardButton.type = 'button'
      cardButton.className = 'command-zone-card'
      cardButton.draggable = !locked && socket.connected && seat.isMine && !turnState.rulesEnabled
      cardButton.title = turnState.rulesEnabled || locked
        ? `${zone.card.name} (${zone.label} zone)`
        : `Drag ${zone.card.name} out of the ${zone.label} zone`
      cardButton.setAttribute('aria-label', `${zone.card.name}, ${zone.label} zone`)
      cardButton.dataset.commandCardId = zone.card.id
      cardButton.addEventListener('dragstart', (event) => {
        if (isReadOnly()) {
          event.preventDefault()
          return
        }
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
      if (!locked && isCommanderCard && seat.isMine && turnState.rulesEnabled && zone.card.rulesSpell) {
        cardButton.title = `Click to cast ${zone.card.name} from the command zone`
        cardButton.addEventListener('click', () => {
          if (!isReadOnly()) openRulesCastDialog(zone.card!, 'commander')
        })
      }

      const commandImageUrl = zone.card.isTransformed && zone.card.backImageUrl ? zone.card.backImageUrl : zone.card.imageUrl
      const image = document.createElement('img')
      image.src = sanitizeCardImageUrl(commandImageUrl)
      image.alt = zone.card.name
      image.draggable = false
      cardButton.append(image)
      const commandCard = zone.card
      cardPreview.attach(
        cardButton,
        commandImageUrl,
        commandCard.name,
        () => buildCardInspectData(commandCard, store.getSeats(), store.getTurnState(), getSeatDisplayName, `${zone.label} Zone · ${getSeatDisplayName(seat)}`),
      )
      slot.append(cardButton)
    }
  }

  function renderSupplementalLibrary(seat: SeatSnapshot): void {
    const locked = isReadOnly()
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
      button.draggable = !locked && socket.connected && seat.isMine
      button.disabled = !socket.connected || locked
      button.title = seat.isMine && !locked
        ? `${pile.label} deck: ${pile.count} cards. Drag to your hand to draw or to a battlefield to play. Right-click to search.`
        : `${pile.label} deck: ${pile.count} cards. Right-click to search.`
      button.setAttribute('aria-label', button.title)
      const stack = document.createElement('span')
      stack.className = 'deck-stack'
      stack.setAttribute('aria-hidden', 'true')
      stack.append(document.createElement('span'), document.createElement('span'), document.createElement('span'))
      button.append(stack)
      button.addEventListener('dragstart', (event) => {
        if (isReadOnly()) {
          event.preventDefault()
          return
        }
        setCardDragImage(event, stack)
        event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: 'supplemental-pile', pile: pile.key }))
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
      })
      button.addEventListener('click', () => {
        if (seat.isMine && !isReadOnly()) drawSupplementalCard(pile.key)
      })
      return button
    }))
  }

  function renderManaCounters(seat: SeatSnapshot): void {
    const turnState = store.getTurnState()
    const locked = isReadOnly()
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    for (const color of [...manaColors, { id: 'colorless', label: 'Colorless' }] as const) {
      const value = seat.manaCounters[color.id]
      const button = panel.querySelector<HTMLButtonElement>(`[data-mana-counter="${color.id}-${seat.id}"]`)!
      button.querySelector<HTMLElement>(`[data-mana-value="${color.id}-${seat.id}"]`)!.textContent = String(value)
      button.disabled = !socket.connected || locked || !seat.isMine
      button.setAttribute('aria-label', `${players[seat.id - 1].seat} ${color.label} mana: ${value}`)
      button.title = turnState.rulesEnabled
        ? `${color.label} mana pool: basic lands add mana automatically; left-click/Up to add manually, right-click/Down to subtract.`
        : `${color.label} mana: left-click or press Up to add 1; right-click or press Down to subtract.`
    }
  }

  function renderCommanderDamage(seat: SeatSnapshot): void {
    const locked = isReadOnly()
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    panel.querySelectorAll<HTMLButtonElement>('[data-damage-target]').forEach((button) => {
      const sourceSeatId = Number(button.dataset.damageSource)
      const source = players[sourceSeatId - 1]
      const kind = button.dataset.damageKind === 'partner' ? 'partner' : 'commander'
      if (!source) return
      const damage = seat.commanderDamage?.[sourceSeatId]?.[kind] ?? 0
      panel.querySelector<HTMLElement>(`[data-damage-value="${seat.id}-${sourceSeatId}-${kind}"]`)!.textContent = String(damage)
      button.disabled = !socket.connected || locked || !seat.isMine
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
    const locked = isReadOnly()
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    const youTag = panel.querySelector<HTMLElement>(`[data-you-tag="${seat.id}"]`)!
    const eliminatedTag = panel.querySelector<HTMLElement>(`[data-eliminated-tag="${seat.id}"]`)!
    const seatButton = panel.querySelector<HTMLButtonElement>(`[data-seat-action="${seat.id}"]`)!
    const isConnected = socket.connected
    const libraryZone = panel.querySelector<HTMLElement>(`[data-library-zone="${seat.id}"]`)!
    const libraryStack = panel.querySelector<HTMLElement>('[data-library-stack]')!
    const libraryTopButton = panel.querySelector<HTMLButtonElement>('[data-library-top-card]')!
    libraryStack.draggable = !locked && isConnected && seat.isMine && seat.deckCount > 0 && !turnState.rulesEnabled
    libraryStack.classList.toggle('is-empty', seat.deckCount === 0)
    const libraryTopCard = seat.libraryTopCard
    const canCastOrPlayFromTop = seat.canPlayTopCard === true
    const plotFromTop = libraryTopCard?.rulesKeywordAbilities?.plot
    libraryTopButton.hidden = !libraryTopCard
    libraryTopButton.textContent = libraryTopCard ? `Top: ${libraryTopCard.name}` : ''
    libraryTopButton.title = libraryTopCard
      ? `${libraryTopCard.name} is on top of ${seat.isMine ? 'your' : `${getSeatDisplayName(seat)}'s`} library (hold Ctrl to inspect).${canCastOrPlayFromTop || plotFromTop ? ' Click to play or cast.' : ''}`
      : ''
    if (libraryZone.dataset.topPreviewBound !== 'true') {
      libraryZone.dataset.topPreviewBound = 'true'
      libraryZone.addEventListener('pointerenter', (event) => {
        const latestSeat = store.getSeats().find((s) => s.id === seat.id)
        const top = latestSeat?.libraryTopCard
        if (!top?.imageUrl) return
        const ctrlHeld = 'ctrlKey' in event && (event as MouseEvent).ctrlKey === true
        cardPreview.setHoveredCard(
          libraryZone,
          top.imageUrl,
          top.name,
          () => {
            const curSeat = store.getSeats().find((s) => s.id === seat.id)
            const curTop = curSeat?.libraryTopCard
            if (!curSeat || !curTop) return null
            return buildCardInspectData(
              curTop,
              store.getSeats(),
              store.getTurnState(),
              getSeatDisplayName,
              `Top of Library · ${getSeatDisplayName(curSeat)}`,
            )
          },
          { ctrlKey: ctrlHeld },
        )
      })
      libraryZone.addEventListener('pointerleave', () => {
        if (cardPreview.getHoveredCard() === libraryZone) {
          cardPreview.clearWithin(libraryZone)
        }
      })
    } else if (cardPreview.getHoveredCard() === libraryZone) {
      if (libraryTopCard?.imageUrl) {
        cardPreview.setHoveredCard(
          libraryZone,
          libraryTopCard.imageUrl,
          libraryTopCard.name,
          () => buildCardInspectData(
            libraryTopCard,
            store.getSeats(),
            store.getTurnState(),
            getSeatDisplayName,
            `Top of Library · ${getSeatDisplayName(seat)}`,
          ),
        )
      } else {
        cardPreview.clearWithin(libraryZone)
      }
    }
    libraryTopButton.disabled = !isConnected || locked || !seat.isMine || !(canCastOrPlayFromTop || plotFromTop)
    libraryTopButton.onclick = () => {
      if (!libraryTopCard || !seat.isMine || isReadOnly()) return
      void (async () => {
        if (plotFromTop && await promptDialog.confirm(
          libraryTopCard.name,
          `Plot ${libraryTopCard.name} (${manaCostText(plotFromTop.manaCost)})?`,
          {
            confirmLabel: 'Plot',
            cancelLabel: canCastOrPlayFromTop ? 'Cast / Play instead' : 'Cancel',
            eyebrow: 'DECISION',
            card: libraryTopCard,
            zoneLabel: 'library',
          },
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
    const gameOngoing = turnState.gameStarted === true && turnState.gameOver !== true
    const anySeatOccupied = seats.some((item) => item.occupied)
    resetBoardButton.disabled = !isConnected || locked || ((anySeatOccupied || gameOngoing) && !mine)

    youTag.hidden = !seat.isMine
    const renameButton = panel.querySelector<HTMLButtonElement>(`[data-rename-seat="${seat.id}"]`)
    if (renameButton) {
      renameButton.hidden = !seat.isMine
      renameButton.disabled = !isConnected || locked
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
    seatButton.disabled = !isConnected || locked || (!seat.isMine && (seat.occupied || Boolean(mine) || gameOngoing))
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
    const inlineCounters = document.querySelector<HTMLElement>(`[data-seat-player-counters="${seat.id}"]`)
    if (inlineCounters) {
      const counterSeat = seat as SeatSnapshot & {
        experienceCounters?: number
        radCounters?: number
      }
      const entries: Array<[string, string, number, string]> = [
        ['Poison', '☠', seat.poisonCounters ?? 0, 'If a player has 10 or more poison counters, they lose the game (CR 704.5c).'],
        ['XP', 'XP', counterSeat.experienceCounters ?? 0, 'Experience counters are used by cards that scale with or check your experience.'],
        ['Energy', '⚡', seat.energyCounters ?? 0, 'Energy counters can be spent to pay {E} costs on cards and abilities.'],
        ['Rad', '☢', counterSeat.radCounters ?? 0, 'At the beginning of your precombat main phase, mill cards equal to your rad counters; for each nonland milled, lose 1 life and remove a rad counter.'],
        ['Tickets', 'TK', seat.ticketCounters ?? 0, 'Ticket counters can be spent to place stickers from your sticker sheets.'],
      ]
      const nonZero = entries.filter(([, , value]) => value > 0)
      const chips: HTMLElement[] = []
      if (turnState.monarchSeatId === seat.id) {
        const monarchChip = document.createElement('span')
        monarchChip.className = 'seat-inline-counter-chip is-monarch'
        monarchChip.dataset.seatMonarchBadge = String(seat.id)
        monarchChip.textContent = '👑 Monarch'
        monarchChip.title = 'The Monarch — At the beginning of your end step, draw a card. Whenever a creature deals combat damage to you, its controller becomes the Monarch (CR 724).'
        monarchChip.setAttribute('aria-label', 'The Monarch')
        chips.push(monarchChip)
      }
      if (seat.hasCityBlessing === true) {
        const blessingChip = document.createElement('span')
        blessingChip.className = 'seat-inline-counter-chip is-city-blessing'
        blessingChip.dataset.seatCityBlessingBadge = String(seat.id)
        blessingChip.textContent = "🏛 City's Blessing"
        blessingChip.title = "City's Blessing — You have the city's blessing for the rest of the game (CR 702.131)."
        blessingChip.setAttribute('aria-label', "City's Blessing")
        chips.push(blessingChip)
      }
      for (const [label, symbol, value, explanation] of nonZero) {
        const chip = document.createElement('span')
        chip.className = `seat-inline-counter-chip is-${label.toLowerCase()}`
        chip.textContent = `${symbol} ${value}`
        chip.title = `${label}: ${value} — ${explanation}`
        chip.setAttribute('aria-label', `${value} ${label.toLowerCase()} counter${value === 1 ? '' : 's'}. ${explanation}`)
        chips.push(chip)
      }
      inlineCounters.hidden = chips.length === 0
      inlineCounters.replaceChildren(...chips)
    }
    document.querySelector<HTMLElement>(`[data-city-blessing="${seat.id}"]`)!.hidden = true
    document.querySelector<HTMLElement>(`[data-enduring-story="${seat.id}"]`)!.hidden = seat.hasEnduringStory !== true
    document.querySelectorAll<HTMLButtonElement>(`[data-life-seat="${seat.id}"]`).forEach((button) => {
      button.disabled = !isConnected || locked || !seat.isMine || seat.isEliminated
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
        if (topCard?.imageUrl) preview.src = sanitizeCardImageUrl(topCard.imageUrl)
        preview.closest('.rail-zone')?.classList.toggle('has-top-card', Boolean(topCard?.imageUrl))
      }
    }
    document.querySelector(`[data-phased-out-count="${seat.id}"]`)!.textContent =
      String(seat.phasedOutCards?.length ?? 0)
  }

  document.querySelectorAll<HTMLButtonElement>('[data-life-adjust]').forEach((button) => {
    button.addEventListener('click', () => {
      if (isReadOnly()) return
      adjustSeatLife(Number(button.dataset.lifeSeat), Number(button.dataset.lifeAdjust))
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-command-counter]').forEach((button) => {
    bindSteppedCounter(button, 2, (delta) => {
      if (isReadOnly()) return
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
      if (isReadOnly()) return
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
      if (isReadOnly()) return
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
      seats: store.getSeats(),
      mine: store.ownedSeat(),
      isConnected: socket.connected,
      isReadOnly: isReadOnly(),
      socket,
      cardPreview,
      getSeatDisplayName,
    })
  }

  return {
    renderCommandZones,
    renderSupplementalLibrary,
    renderManaCounters,
    renderCommanderDamage,
    renderSeatHeaderAndUtilityZones,
    renderPlanechaseHud,
  }
}
