import type { InspectableCard } from '../domain/card-inspect-model.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type {
  InspectionPlacement,
  PendingInspection,
  PendingLandcycling,
  SeatSnapshot,
} from '../models.ts'
import { attachCardViewPreview } from '../ui/card-view.ts'
import type { DialogGalleryContext } from '../ui/decision-dialog-chrome.ts'
import { createTargetGalleryTile } from '../ui/target-gallery.ts'
import type { LibraryCardPreview } from './effect-decision-dialog.ts'

export function isSearchStyleInspection(
  inspection: PendingInspection | null,
): inspection is PendingInspection {
  if (!inspection) return false
  if (inspection.mode === 'planarAtlas' || inspection.mode === 'aladdinsLamp') return true
  return inspection.mode === 'chooseToHand' && inspection.cards.length <= 2
}

export function renderTopDeckInspectionCards(opts: {
  inspection: PendingInspection | null
  container: HTMLElement
  isResolving: boolean
  onChoosePlacement: (index: number, placement: InspectionPlacement) => void
  cardPreview?: LibraryCardPreview
  galleryContext?: DialogGalleryContext
}): void {
  const { inspection, container, isResolving, onChoosePlacement, cardPreview, galleryContext } = opts
  cardPreview?.clearWithin(container)
  if (!inspection) {
    container.replaceChildren()
    return
  }

  const choices: { placement: InspectionPlacement; label: string }[] = inspection.mode === 'chooseToHand'
    ? [{ placement: 'hand', label: 'Put into hand' }, { placement: 'bottom', label: 'Put on bottom' }]
    : inspection.mode === 'aladdinsLamp'
      ? [{ placement: 'top', label: 'Draw this card' }, { placement: 'bottom', label: 'Put on bottom' }]
      : ['fertileThicket', 'planarAtlas'].includes(inspection.mode)
        ? [{ placement: 'top', label: 'Reveal and put on top' }, { placement: 'bottom', label: 'Put on bottom' }]
        : inspection.mode === 'reorder'
          ? [{ placement: 'top', label: 'Keep on top in this order' }]
          : inspection.mode === 'scry'
            ? [{ placement: 'top', label: 'Keep on top' }, { placement: 'bottom', label: 'Put on bottom' }]
            : [{ placement: 'top', label: 'Keep on top' }, { placement: 'graveyard', label: 'Put in graveyard' }]

  container.replaceChildren(...inspection.cards.map((card, index) => {
    const item = document.createElement('article')
    item.className = 'inspection-card-item'

    const image = document.createElement('img')
    image.className = 'inspection-card-image'
    image.src = sanitizeCardImageUrl(card.imageUrl)
    image.alt = card.cardName
    const nameCaption = document.createElement('span')
    nameCaption.className = 'inspection-card-name'
    nameCaption.textContent = card.cardName
    item.append(image, nameCaption)

    const actions = document.createElement('div')
    actions.className = 'inspection-card-actions'
    for (const choice of choices) {
      if (inspection.mode === 'fertileThicket'
        && choice.placement === 'top' && card.isBasicLand !== true) continue
      if (inspection.mode === 'planarAtlas'
        && choice.placement === 'top' && card.isLand !== true) continue
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = inspection.placements[index] === choice.placement
        ? `Selected: ${choice.label}` : choice.label
      const anotherCardOnTop = ['fertileThicket', 'planarAtlas', 'aladdinsLamp'].includes(inspection.mode)
        && choice.placement === 'top'
        && inspection.placements.some((placement, otherIndex) =>
          otherIndex !== index && placement === 'top')
      button.disabled = inspection.placements[index] !== null
        || anotherCardOnTop || isResolving
      button.addEventListener('click', () => onChoosePlacement(index, choice.placement))
      actions.append(button)
    }
    item.append(actions)
    if (card.imageUrl) {
      const inspectCard: InspectableCard = card.cardSnapshot ?? {
        id: card.id ?? `${card.cardName}-${index}`,
        name: card.cardName,
        type_line: card.isBasicLand ? 'Basic Land' : card.isLand ? 'Land' : card.isCreature ? 'Creature' : '',
        imageUrl: card.imageUrl,
      }
      attachCardViewPreview({
        element: item,
        cardPreview,
        imageUrl: card.imageUrl,
        name: card.cardName,
        inspectCard,
        seats: galleryContext?.getSeats,
        turnState: galleryContext?.getTurnState,
        getSeatDisplayName: galleryContext?.getSeatDisplayName,
        zoneLabel: 'library',
      })
    }
    return item
  }))
  cardPreview?.refresh()
}

export function createUnifiedSearchDialogView(opts: {
  dialog: HTMLDialogElement
  eyebrowEl: HTMLElement | null
  titleEl: HTMLHeadingElement
  statusEl: HTMLOutputElement
  filterInput: HTMLInputElement | null
  cardsContainer: HTMLDivElement
  failButton: HTMLButtonElement
  declineButton: HTMLButtonElement
  ownedSeat: () => SeatSnapshot | undefined
  cardPreview?: LibraryCardPreview
  galleryContext?: DialogGalleryContext
}) {
  const {
    dialog,
    eyebrowEl,
    titleEl,
    statusEl,
    filterInput,
    cardsContainer,
    failButton,
    declineButton,
    ownedSeat,
    cardPreview,
    galleryContext,
  } = opts

  function applySearchFilter(): void {
    if (!filterInput) return
    const query = filterInput.value.trim().toLocaleLowerCase('en')
    for (const child of [...cardsContainer.children]) {
      if (!(child instanceof HTMLElement)) continue
      if (child.classList.contains('library-search-empty')) continue
      const text = (child.getAttribute('aria-label') ?? child.textContent ?? '').toLocaleLowerCase('en')
      child.hidden = query.length > 0 && !text.includes(query)
    }
  }
  filterInput?.addEventListener('input', applySearchFilter)

  function renderUnifiedSearchTiles(
    entries: Array<{ id: string; name: string; imageUrl: string; inspectCard: InspectableCard; onPick: () => void }>,
    disabled: boolean,
    isBehold = false,
  ): void {
    cardPreview?.clearWithin(cardsContainer)
    const seats = galleryContext?.getSeats() ?? []
    const turnState = galleryContext?.getTurnState()
    const getSeatDisplayName = galleryContext?.getSeatDisplayName
    const ownerLabel = isBehold && ownedSeat() && getSeatDisplayName ? getSeatDisplayName(ownedSeat()!) : undefined
    if (entries.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'library-search-empty'
      empty.textContent = 'No legal matching cards found.'
      cardsContainer.replaceChildren(empty)
    } else {
      const tiles = entries.map((entry) => {
        const tile = createTargetGalleryTile({
          doc: document,
          card: entry.inspectCard,
          ownerLabel,
          ariaLabel: `Choose ${entry.name}`,
          onSelect: entry.onPick,
          cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
          zoneLabel: isBehold ? undefined : 'library',
          searchMode: !isBehold,
        })
        tile.classList.add('landcycling-card-choice')
        tile.disabled = disabled
        return tile
      })
      cardsContainer.replaceChildren(...tiles)
    }
    if (filterInput) {
      const showFilter = entries.length > 6
      filterInput.hidden = !showFilter
      if (showFilter) applySearchFilter()
    }
    cardPreview?.refresh()
  }

  function renderLandcyclingCards(
    pendingLandcycling: PendingLandcycling | null,
    isResolving: boolean,
    onPickCard: (cardId: string) => void,
  ): void {
    const isBehold = pendingLandcycling?.choiceKind === 'behold'
    if (eyebrowEl) eyebrowEl.textContent = isBehold ? 'DECISION' : 'SEARCH'
    dialog.classList.toggle('unified-search-dialog', !isBehold)
    const entries = (pendingLandcycling?.cards ?? []).map((card) => ({
      id: card.id,
      name: card.name,
      imageUrl: card.imageUrl,
      inspectCard: card.cardSnapshot ?? {
        id: card.id,
        name: card.name,
        type_line: card.type_line,
        imageUrl: card.imageUrl,
      },
      onPick: () => onPickCard(card.id),
    }))
    renderUnifiedSearchTiles(entries, isResolving, isBehold)
    failButton.textContent = 'Fail to find'
    failButton.disabled = isResolving
    failButton.hidden = isBehold
    declineButton.hidden = pendingLandcycling?.optionalSearch !== true
    declineButton.textContent = isBehold ? "Don't behold" : "Don't search"
    declineButton.disabled = isResolving
  }

  function renderSearchInspectionDialog(
    inspection: PendingInspection,
    isResolving: boolean,
    onPickOriginalIndex: (originalIndex: number) => void,
  ): void {
    if (eyebrowEl) eyebrowEl.textContent = 'SEARCH'
    dialog.classList.add('unified-search-dialog')
    titleEl.textContent = inspection.mode === 'planarAtlas'
      ? 'Planar Atlas'
      : inspection.mode === 'aladdinsLamp'
        ? "Aladdin's Lamp"
        : 'Choose a card'
    statusEl.textContent = inspection.mode === 'planarAtlas'
      ? 'Choose a land card from the looked-at cards to reveal and put on top, or put all on the bottom.'
      : inspection.mode === 'aladdinsLamp'
        ? 'Choose one card from the looked-at cards to draw (the rest go on the bottom in a random order).'
        : 'Choose one card to put into your hand (the other goes on the bottom of your library).'
    const legalIndexed = inspection.cards
      .map((card, originalIndex) => ({ card, originalIndex }))
      .filter(({ card }) => inspection.mode !== 'planarAtlas' || card.isLand === true)
    renderUnifiedSearchTiles(
      legalIndexed.map(({ card, originalIndex }) => ({
        id: card.id ?? `${card.cardName}-${originalIndex}`,
        name: card.cardName,
        imageUrl: card.imageUrl,
        inspectCard: card.cardSnapshot ?? {
          id: card.id ?? `${card.cardName}-${originalIndex}`,
          name: card.cardName,
          type_line: card.isBasicLand ? 'Basic Land' : card.isLand ? 'Land' : card.isCreature ? 'Creature' : '',
          imageUrl: card.imageUrl,
        },
        onPick: () => onPickOriginalIndex(originalIndex),
      })),
      isResolving,
      false,
    )
    const canPutAllBottom = inspection.mode === 'planarAtlas'
    failButton.hidden = !canPutAllBottom
    failButton.textContent = 'Put all on bottom'
    failButton.disabled = isResolving
    declineButton.hidden = true
  }

  function clearFilter(): void {
    if (filterInput) filterInput.value = ''
  }

  return {
    renderLandcyclingCards,
    renderSearchInspectionDialog,
    clearFilter,
  }
}
