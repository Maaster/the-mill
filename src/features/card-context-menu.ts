// Card & library context menus (#card-context-menu, #library-context-menu):
// data-driven MenuItemDescriptor rendering, menu positioning, full keyboard navigation,
// and composition root delegating item building to card-context-menu-visibility.ts
// and action dispatch to card-context-menu-actions.ts.

import type { Socket } from 'socket.io-client'
import type {
  BattlefieldCard,
  LandManaAbilityOption,
  SeatSnapshot,
  ServerResponse,
  TurnState,
} from '../models.ts'
import type { ActivationDialog, PromptDialog } from '../ui/prompt-dialog.ts'
import type { SpellSourceZone } from './spell-cast-controller.ts'
import type { LandSourceZone, PlayLandChoices } from './land-controller.ts'
import type { createAbilityActivationController } from './ability-activation-controller.ts'
import type { initializeLibraryActions } from './library-actions.ts'
import {
  buildCardContextMenuItems,
  type MenuItemDescriptor,
} from './card-context-menu-visibility.ts'
import { createCardContextMenuActions } from './card-context-menu-actions.ts'

export type { MenuItemDescriptor } from './card-context-menu-visibility.ts'

export type ContextSearchZone = 'library' | 'attraction' | 'contraption' | 'special'

export type CardContextMenuOptions = {
  isTransformed?: boolean
  showTransform?: boolean
  showSort?: boolean
  showBattlefield?: boolean
  tokenId?: string
}

export type CardContextMenuDeps = {
  socket: Socket
  activationDialog: ActivationDialog
  promptDialog: PromptDialog
  libraryActions: ReturnType<typeof initializeLibraryActions>
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSelectedBattlefieldCardIds: () => Set<string>
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  getCardActionIds: (cardId: string | undefined) => string[]
  getActionBattlefieldCards: (cardId: string | undefined) => BattlefieldCard[]
  emitCardAction: (
    cardIds: string[],
    fallbackError: string,
    emitOne: (cardId: string, acknowledge: (error: Error | null, response: ServerResponse) => void) => void,
    successMessage?: string,
  ) => void
  openRulesCastDialog: (card: SeatSnapshot['handCards'][number], sourceZone?: SpellSourceZone) => void
  playLand: (cardId: string, choices?: PlayLandChoices, sourceZone?: LandSourceZone) => void
  requestLandManaChoice: (cardId: string, options: LandManaAbilityOption[]) => void
  getLandManaAbilityChoices: (card: BattlefieldCard | undefined) => LandManaAbilityOption[]
  getLandManaAbilityLabel: (option: LandManaAbilityOption) => string
  openRegenerateCostDialog: ReturnType<typeof createAbilityActivationController>['openRegenerateCostDialog']
  openEquipCostDialog: ReturnType<typeof createAbilityActivationController>['openEquipCostDialog']
  activateKeywordAbility: ReturnType<typeof createAbilityActivationController>['activateKeywordAbility']
  openKeywordAbilityTargetDialog: ReturnType<typeof createAbilityActivationController>['openKeywordAbilityTargetDialog']
  openSpecializeAbilityDialog: ReturnType<typeof createAbilityActivationController>['openSpecializeAbilityDialog']
  openCrewAbilityDialog: ReturnType<typeof createAbilityActivationController>['openCrewAbilityDialog']
  openCraftAbilityDialog: ReturnType<typeof createAbilityActivationController>['openCraftAbilityDialog']
  runLandActivation: ReturnType<typeof createAbilityActivationController>['runLandActivation']
  getLandActivatedAbilityLabel: ReturnType<typeof createAbilityActivationController>['getLandActivatedAbilityLabel']
  getKeywordAbilityManaCost: ReturnType<typeof createAbilityActivationController>['getKeywordAbilityManaCost']
  openCombatChoice: (kind: 'attacker' | 'blocker', cardId: string) => void
  openLibrarySearch: (seatId: number, zone?: ContextSearchZone) => void
  moveCardToLibrary: (id: string, targetSeatId: number, position?: 'top' | 'bottom') => Promise<void>
  sortOwnedHandByManaValue: (seatId: number) => Promise<void>
  openCardInspect?: (cardId: string) => void
  openAskJudge?: (cardId: string) => void
  openChangePrinting?: (cardId: string) => void
  paySearchLockExemption?: (cardId: string, cardName?: string) => void
  discardCirclingVultures?: (cardId: string) => void
}

function queryCardContextMenuDom() {
  const libraryContextMenu = document.querySelector<HTMLDivElement>('#library-context-menu')!
  const cardContextMenu = document.querySelector<HTMLDivElement>('#card-context-menu')!

  return {
    libraryContextMenu,
    libraryContextMenuItems: Array.from(libraryContextMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')),
    fetchBasicMenuItems: Array.from(libraryContextMenu.querySelectorAll<HTMLButtonElement>('[data-basic-land]')),
    fetchBasicSeparator: libraryContextMenu.querySelector<HTMLElement>('[data-basic-land-separator]')!,
    librarySearchMenuItem: libraryContextMenu.querySelector<HTMLButtonElement>('[data-library-menu-action="search"]')!,
    drawBottomMenuItem: libraryContextMenu.querySelector<HTMLButtonElement>('[data-library-menu-action="draw-bottom"]')!,
    discoverMenuItem: libraryContextMenu.querySelector<HTMLButtonElement>('[data-library-menu-action="discover"]')!,
    cascadeMenuItem: libraryContextMenu.querySelector<HTMLButtonElement>('[data-library-menu-action="cascade"]')!,
    cardContextMenu,
    cardContextMenuParent: cardContextMenu.parentElement!,
  }
}

export type CardContextMenuDom = ReturnType<typeof queryCardContextMenuDom>

function positionMenu(menu: HTMLDivElement, event: MouseEvent): void {
  menu.hidden = false
  const bounds = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - bounds.width - 8))}px`
  menu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - bounds.height - 8))}px`
}

function renderCardContextMenuItems(menu: HTMLDivElement, items: MenuItemDescriptor[]): HTMLButtonElement[] {
  const fragment = document.createDocumentFragment()
  const buttons: HTMLButtonElement[] = []

  for (const item of items) {
    if (item.separatorBefore && buttons.length > 0) {
      const separator = document.createElement('span')
      separator.className = 'library-context-separator'
      separator.setAttribute('role', 'separator')
      if (item.separatorDataset) {
        for (const [key, value] of Object.entries(item.separatorDataset)) {
          separator.dataset[key] = value
        }
      }
      fragment.append(separator)
    }

    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.tabIndex = -1
    button.dataset.cardMenuAction = item.action
    button.textContent = item.label
    if (item.disabled) button.disabled = true
    if (item.danger) button.classList.add('is-danger')
    if (item.title) button.title = item.title
    if (item.dataset) {
      for (const [key, value] of Object.entries(item.dataset)) {
        button.dataset[key] = value
      }
    }
    button.addEventListener('click', () => {
      void item.onSelect()
    })
    buttons.push(button)
    fragment.append(button)
  }

  menu.replaceChildren(fragment)
  return buttons
}

function handleContextMenuKeydown(
  event: KeyboardEvent,
  getEnabledItems: () => HTMLButtonElement[],
  closeMenu: (restoreFocus?: boolean) => void,
  restoreFocusOnTab: boolean,
): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    closeMenu(true)
    return
  }
  if (event.key === 'Tab') {
    if (restoreFocusOnTab) event.preventDefault()
    closeMenu(restoreFocusOnTab)
    return
  }
  const availableItems = getEnabledItems()
  if (availableItems.length === 0) return
  const currentIndex = availableItems.indexOf(document.activeElement as HTMLButtonElement)
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const direction = event.key === 'ArrowDown' ? 1 : -1
    const nextIndex = currentIndex === -1
      ? (direction === 1 ? 0 : availableItems.length - 1)
      : (currentIndex + direction + availableItems.length) % availableItems.length
    availableItems[nextIndex]?.focus()
  } else if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    availableItems[event.key === 'Home' ? 0 : availableItems.length - 1]?.focus()
  }
}

export function createCardContextMenuController(deps: CardContextMenuDeps) {
  const {
    socket, libraryActions, getSeats, getTurnState, ownedSeat, showTableNotice, openLibrarySearch,
  } = deps
  const dom = queryCardContextMenuDom()
  let libraryContextMenuTrigger: HTMLElement | null = null
  let cardContextMenuTrigger: HTMLElement | null = null

  function closeLibraryContextMenu(restoreFocus = false): void {
    if (dom.libraryContextMenu.hidden) return
    dom.libraryContextMenu.hidden = true
    if (restoreFocus) libraryContextMenuTrigger?.focus()
    libraryContextMenuTrigger = null
  }

  function openLibraryContextMenu(
    event: MouseEvent,
    trigger: HTMLElement,
    seatId: number,
    zone: ContextSearchZone = 'library',
  ): void {
    event.preventDefault()
    if (!ownedSeat() || (getTurnState().rulesEnabled === true && zone === 'library')) {
      closeLibraryContextMenu()
      return
    }
    libraryContextMenuTrigger = trigger
    dom.libraryContextMenu.dataset.seatId = String(seatId)
    dom.libraryContextMenu.dataset.libraryKind = zone
    const seat = getSeats().find((item) => item.id === seatId)
    const canViewDeckOptions = zone === 'library' && seat?.isMine === true
    for (const item of dom.fetchBasicMenuItems) {
      item.hidden = !canViewDeckOptions || !seat.fetchableBasicLands.includes(item.dataset.basicLand ?? '')
    }
    dom.fetchBasicSeparator.hidden = dom.fetchBasicMenuItems.every((item) => item.hidden)
    dom.librarySearchMenuItem.disabled = !socket.connected || !ownedSeat()
    dom.librarySearchMenuItem.textContent = zone === 'attraction' ? 'Search Attractions'
      : zone === 'contraption' ? 'Search Contraptions'
        : zone === 'special' ? 'Search Extra Decks' : 'Search'
    const hasPendingLibraryChoice = Boolean(seat?.pendingDiscover || seat?.pendingCascade)
    const deckActionDisabled = !socket.connected || !canViewDeckOptions || !seat?.deckCount || hasPendingLibraryChoice
    dom.drawBottomMenuItem.hidden = zone !== 'library'
    dom.drawBottomMenuItem.disabled = deckActionDisabled
    dom.discoverMenuItem.hidden = zone !== 'library'
    dom.cascadeMenuItem.hidden = zone !== 'library'
    dom.discoverMenuItem.disabled = deckActionDisabled
    dom.cascadeMenuItem.disabled = deckActionDisabled
    positionMenu(dom.libraryContextMenu, event)
    dom.libraryContextMenuItems.find((item) => !item.hidden && !item.disabled)?.focus()
  }

  function closeCardContextMenu(restoreFocus = false): void {
    if (dom.cardContextMenu.hidden) return
    dom.cardContextMenu.hidden = true
    if (restoreFocus) cardContextMenuTrigger?.focus()
    cardContextMenuTrigger = null
    if (dom.cardContextMenu.parentElement !== dom.cardContextMenuParent) {
      dom.cardContextMenuParent.append(dom.cardContextMenu)
    }
  }

  const actions = createCardContextMenuActions(deps, closeCardContextMenu)

  function getEnabledCardMenuItems(): HTMLButtonElement[] {
    return Array.from(dom.cardContextMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .filter((item) => !item.hidden && !item.disabled)
  }

  function openCardContextMenu(
    event: MouseEvent,
    trigger: HTMLElement,
    cardId: string | undefined,
    options: CardContextMenuOptions = {},
  ): void {
    event.preventDefault()
    event.stopPropagation()
    cardContextMenuTrigger = trigger
    const dialog = trigger.closest<HTMLDialogElement>('dialog[open]')
    if (dialog && !dialog.contains(dom.cardContextMenu)) dialog.append(dom.cardContextMenu)
    dom.cardContextMenu.dataset.cardId = cardId ?? ''
    const items = buildCardContextMenuItems(deps, actions, cardId, options)
    const renderedButtons = renderCardContextMenuItems(dom.cardContextMenu, items)
    positionMenu(dom.cardContextMenu, event)
    renderedButtons.find((item) => !item.hidden && !item.disabled)?.focus()
  }

  document.addEventListener('pointerdown', (event) => {
    if (event.target instanceof Node && !dom.libraryContextMenu.contains(event.target)) closeLibraryContextMenu()
    if (event.target instanceof Node && !dom.cardContextMenu.contains(event.target)) closeCardContextMenu()
  })

  dom.cardContextMenu.addEventListener('keydown', (event) => {
    if (dom.cardContextMenu.hidden) return
    handleContextMenuKeydown(event, getEnabledCardMenuItems, closeCardContextMenu, true)
  })
  document.addEventListener('keydown', (event) => {
    if (dom.cardContextMenu.hidden) return
    if (event.target instanceof Node && dom.cardContextMenu.contains(event.target)) return
    handleContextMenuKeydown(event, getEnabledCardMenuItems, closeCardContextMenu, true)
  })

  document.addEventListener('keydown', (event) => {
    if (dom.libraryContextMenu.hidden) return
    handleContextMenuKeydown(
      event,
      () => dom.libraryContextMenuItems.filter((item) => !item.hidden && !item.disabled),
      closeLibraryContextMenu,
      false,
    )
  })

  dom.libraryContextMenuItems.forEach((item) => item.addEventListener('click', () => closeLibraryContextMenu(true)))
  dom.librarySearchMenuItem.addEventListener('click', () => openLibrarySearch(
    Number(dom.libraryContextMenu.dataset.seatId),
    dom.libraryContextMenu.dataset.libraryKind as ContextSearchZone | undefined,
  ))
  dom.drawBottomMenuItem.addEventListener('click', () => libraryActions.drawBottom(Number(dom.libraryContextMenu.dataset.seatId)))
  dom.discoverMenuItem.addEventListener('click', () => libraryActions.startDiscover(Number(dom.libraryContextMenu.dataset.seatId)))
  dom.cascadeMenuItem.addEventListener('click', () => libraryActions.startCascade(Number(dom.libraryContextMenu.dataset.seatId)))
  dom.fetchBasicMenuItems.forEach((item) => item.addEventListener('click', () => {
    const landType = item.dataset.basicLand
    const seatId = Number(dom.libraryContextMenu.dataset.seatId)
    closeLibraryContextMenu(true)
    if (!landType || !socket.connected || ownedSeat()?.id !== seatId) return

    socket.timeout(5000).emit('fetch-basic-land', { landType }, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? `Unable to fetch a basic ${landType}.`)
      else showTableNotice(`Basic ${landType} fetched and library shuffled.`, 'success')
    })
  }))

  return {
    openCardContextMenu,
    closeCardContextMenu,
    openLibraryContextMenu,
    closeLibraryContextMenu,
  }
}
