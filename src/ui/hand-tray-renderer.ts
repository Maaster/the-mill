import type { CardContextMenuOptions, HandCard, SeatSnapshot } from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import { getSeatDisplayName, type TableStore } from '../state/table-store.ts'
import { buildCardInspectData } from '../domain/card-inspect-model.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { createCardPreview } from './card-preview.ts'

type CardPreview = ReturnType<typeof createCardPreview>

export type HandTrayRendererDeps = {
  socket: TableSocket
  store: TableStore
  cardPreview: CardPreview
  toggleHandTrayButton: HTMLButtonElement
  playerHandTray: HTMLElement
  playerHandCount: HTMLElement
  playerHandCards: HTMLDivElement
  setCardDragImage: (event: DragEvent, element: HTMLElement) => void
  openCardContextMenu: (
    event: MouseEvent,
    trigger: HTMLElement,
    cardId?: string,
    options?: CardContextMenuOptions,
  ) => void
  playLand: (cardId: string, options?: Record<string, unknown>, sourceZone?: 'hand' | 'libraryTop' | 'sideboard') => void
  openRulesCastDialog: (card: HandCard, sourceZone?: 'hand' | 'commander' | 'libraryTop' | 'sideboard') => void
}

export function createHandTrayRenderer(deps: HandTrayRendererDeps) {
  const {
    socket,
    store,
    cardPreview,
    toggleHandTrayButton,
    playerHandTray,
    playerHandCount,
    playerHandCards,
    setCardDragImage,
    openCardContextMenu,
    playLand,
    openRulesCastDialog,
  } = deps

  function renderHand(seat: SeatSnapshot | undefined): void {
    const turnState = store.getTurnState()
    const isReadOnly = typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()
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
      image.src = sanitizeCardImageUrl(imageUrl)
      image.alt = accessibleImageName
      image.title = accessibleImageName
      image.loading = 'lazy'
      image.draggable = !isReadOnly && Boolean(seat?.isMine) && socket.connected
      image.dataset.handCardId = card.id
      const hasPriority = !isReadOnly
        && seat?.isMine === true
        && turnState.rulesEnabled === true
        && turnState.prioritySeatId === seat.id
      const sorceryWindow = !isReadOnly
        && seat?.isMine === true
        && turnState.activeSeatId === seat.id
        && ['precombatMain', 'postcombatMain'].includes(turnState.step ?? '')
        && (turnState.stack ?? []).length === 0
      const landPlayLimit = seat?.unlimitedLandPlays === true
        ? Number.POSITIVE_INFINITY
        : 1 + (turnState.additionalLandPlaysThisTurn ?? 0) + (seat?.additionalLandPlays ?? 0)
      const landPlaysUsed = turnState.landPlaysThisTurn
        ?? (turnState.landPlayUsedThisTurn === true ? 1 : 0)
      const canPlayLand = !isReadOnly
        && Boolean(card.landRulesSupported || card.landManaOptions?.length)
        && hasPriority
        && sorceryWindow
        && landPlaysUsed < landPlayLimit
      const canBeginWithGemstone = !isReadOnly
        && card.landEntryChoice?.kind === 'gemstoneCavernsOpeningHand'
        && seat?.isMine === true
        && turnState.turnNumber === 1
        && turnState.activeSeatId !== seat.id
        && turnState.gemstoneCavernsOpeningWindowOpen === true
        && (seat.handCards ?? []).some((handCard) => handCard.id !== card.id)
      const requiresSorceryWindow = card.rulesSpell?.speed === 'sorcery'
        && card.rulesSpell.flash !== true
        && card.rulesSpell.flashCost === undefined
      const canCast = !isReadOnly
        && Boolean(card.rulesSpell)
        && hasPriority
        && (!requiresSorceryWindow || sorceryWindow)
      if (!isReadOnly && card.landRulesSupported && turnState.rulesEnabled) {
        image.title = canBeginWithGemstone
          ? `Begin the game with ${card.name}`
          : canPlayLand
            ? `Play ${card.name}`
            : landPlaysUsed >= landPlayLimit
              ? `${imageName} — your land plays for this turn are used.`
              : `${imageName} — play during your main phase with priority and an empty stack.`
      }
      if (!isReadOnly && card.rulesSpell && !canCast) {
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
        image.addEventListener('click', () => {
          if (typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()) return
          playLand(card.id)
        })
        image.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          if (typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()) return
          playLand(card.id)
        })
      } else if (canCast) {
        image.classList.add('is-rules-castable')
        image.tabIndex = 0
        image.setAttribute('role', 'button')
        image.setAttribute('aria-label', `Cast ${card.name}`)
        image.title = `Cast ${card.name}`
        image.addEventListener('click', () => {
          if (typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()) return
          openRulesCastDialog(card)
        })
        image.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          if (typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()) return
          openRulesCastDialog(card)
        })
      }
      image.addEventListener('dragstart', (event) => {
        if (typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()) {
          event.preventDefault()
          return
        }
        setCardDragImage(event, image)
        event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: 'hand', id: card.id }))
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
      })
      image.addEventListener('contextmenu', (event) => openCardContextMenu(event, image, card.id, {
        isTransformed: Boolean(card.isTransformed),
        showTransform: Boolean(card.backImageUrl),
        showSort: !isReadOnly,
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

  toggleHandTrayButton.addEventListener('click', () => {
    const collapsed = !store.isHandTrayCollapsed()
    store.setHandTrayCollapsed(collapsed)
    playerHandTray.classList.toggle('is-collapsed', collapsed)
    toggleHandTrayButton.setAttribute('aria-expanded', String(!collapsed))
    toggleHandTrayButton.textContent = collapsed ? 'Hand ▴' : 'Hand ▾'
  })

  return { renderHand }
}
