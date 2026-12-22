// Pre-game sideboard editor, Companion declaration, and active Wish play/cast controls.

import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { HandCard, SeatSnapshot, ServerResponse, SideboardCard, TurnState } from '../models.ts'
import { parseCardSpec } from '../services/deck-data.ts'
import type { TableSocket } from '../services/socket.ts'

type SideboardEntryInput = {
  name: string
  quantity: number
}

// Parse plain-text sideboard lines such as "2 Burning Wish" or "1x Legion Angel".
export function parseSideboardText(text: string): SideboardEntryInput[] {
  const byKey = new Map<string, SideboardEntryInput>()
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || /^\/\/|^#|^side\s*board:?$/i.test(line)) continue
    const match = line.match(/^(?:(\d+)\s*x?\s+)?(.+)$/i)
    if (!match) continue
    const quantity = match[1] ? Number.parseInt(match[1], 10) : 1
    const { name } = parseCardSpec(match[2])
    if (!name || !Number.isSafeInteger(quantity) || quantity < 1) continue
    const key = name.toLocaleLowerCase('en')
    const existing = byKey.get(key)
    if (existing) existing.quantity += quantity
    else byKey.set(key, { name, quantity })
  }
  return [...byKey.values()]
}

export function canEditSideboard(turnState: TurnState): boolean {
  if (!turnState.rulesEnabled) return true
  return turnState.turnNumber === 0 || turnState.mulliganWindowOpen === true
}

type SideboardControllerOptions = {
  drawer: HTMLElement
  list: HTMLDivElement
  total: HTMLElement
  toggle: HTMLButtonElement
  editorForm: HTMLFormElement
  cardInput: HTMLInputElement
  clearButton: HTMLButtonElement
  status: HTMLElement
  socket: TableSocket
  cardPreview: { attach: (el: HTMLElement, imageUrl: string, name: string) => void }
  getOwnedSeat: () => SeatSnapshot | undefined
  getTurnState: () => TurnState
  isTableReadOnly?: () => boolean
  onDragStart: (event: DragEvent, item: HTMLElement, name: string) => void
  onMoveCard: (name: string, x: number, y: number) => Promise<void>
  onPlaySideboardCard: (card: HandCard) => void
}

type SideboardController = {
  render: (seat: SeatSnapshot | undefined) => void
  isOpen: () => boolean
  setOpen: (open: boolean) => void
}

export function createSideboardController(options: SideboardControllerOptions): SideboardController {
  const {
    drawer,
    list,
    total,
    toggle,
    editorForm,
    cardInput,
    clearButton,
    status,
    socket,
    cardPreview,
    getOwnedSeat,
    getTurnState,
    isTableReadOnly = () => false,
    onDragStart,
    onMoveCard,
    onPlaySideboardCard,
  } = options

  let open = false

  function emitSideboardUpdate(payload: Record<string, unknown>): Promise<ServerResponse> {
    return new Promise((resolve, reject) => {
      socket.timeout(5000).emit('update-sideboard', payload, (error: Error | null, response: ServerResponse) => {
        if (error) reject(new Error('The table server did not respond.'))
        else resolve(response)
      })
    })
  }

  async function runSideboardMutation(payload: Record<string, unknown>, pendingText: string, successText: string): Promise<void> {
    if (!socket.connected || !getOwnedSeat() || isTableReadOnly()) return
    status.dataset.state = 'loading'
    status.textContent = pendingText
    try {
      const response = await emitSideboardUpdate(payload)
      if (!response.ok) throw new Error(response.error ?? 'Unable to update sideboard.')
      status.dataset.state = 'success'
      status.textContent = successText
    } catch (error) {
      status.dataset.state = 'error'
      status.textContent = error instanceof Error ? error.message : 'Unable to update sideboard.'
    }
  }

  toggle.addEventListener('click', () => {
    if (!getOwnedSeat()) return
    open = !open
    drawer.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
  })

  editorForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const raw = cardInput.value.trim()
    if (!raw) return
    const parsed = parseSideboardText(raw)
    if (parsed.length === 0) return
    const entry = parsed[0]
    cardInput.value = ''
    void runSideboardMutation(
      { action: 'add', name: entry.name, quantity: entry.quantity },
      `Adding ${entry.name} to sideboard...`,
      `Added ${entry.quantity}x ${entry.name} to your sideboard.`,
    )
  })

  clearButton.addEventListener('click', () => {
    void runSideboardMutation({ action: 'clear' }, 'Clearing sideboard...', 'Sideboard cleared.')
  })

  function render(seat: SeatSnapshot | undefined): void {
    const turnState = getTurnState()
    if (!seat) open = false
    toggle.disabled = !socket.connected || !seat
    toggle.setAttribute('aria-expanded', String(open))
    drawer.hidden = !open

    const readOnly = isTableReadOnly()
    const editable = !readOnly && Boolean(seat) && socket.connected && canEditSideboard(turnState)
    editorForm.hidden = !editable
    clearButton.disabled = !editable || (seat?.sideboardCount ?? seat?.sideboard.length ?? 0) === 0

    const individualCards: HandCard[] = seat?.sideboardCards ?? []
    const entries: SideboardCard[] = seat?.sideboard ?? []
    const totalCount = seat?.sideboardCount
      ?? (individualCards.length > 0
        ? individualCards.length
        : entries.reduce((sum, entry) => sum + entry.quantity, 0))
    total.textContent = String(totalCount)
    list.replaceChildren()

    if (totalCount === 0) {
      const emptyState = document.createElement('span')
      emptyState.className = 'sideboard-empty'
      emptyState.textContent = editable
        ? 'No sideboard cards yet. Add a card above or import a Sideboard section.'
        : 'No sideboard cards.'
      list.append(emptyState)
      return
    }

    const canPlayWish = !readOnly && Boolean(seat?.canPlayFromSideboard) && turnState.rulesEnabled && socket.connected
    const firstCardByName = new Map<string, HandCard>()
    for (const card of individualCards) {
      const key = card.name.toLocaleLowerCase('en')
      if (!firstCardByName.has(key)) firstCardByName.set(key, card)
    }

    for (const entry of entries) {
      const card = firstCardByName.get(entry.name.toLocaleLowerCase('en'))
      const wrapper = document.createElement('div')
      wrapper.className = 'sideboard-card-slot'

      const item = document.createElement('button')
      item.type = 'button'
      item.className = 'sideboard-card'
      item.draggable = !readOnly && Boolean(seat) && socket.connected && !turnState.rulesEnabled
      item.title = canPlayWish
        ? `Play or cast ${entry.name} from outside the game (Wish).`
        : `Hold Ctrl to zoom. ${turnState.rulesEnabled || readOnly ? `${entry.name} is outside the game in your sideboard.` : `Drag ${entry.name} onto your battlefield, or click to add it.`}`
      item.setAttribute('aria-label', `${entry.quantity} copies of ${entry.name}`)
      item.addEventListener('dragstart', (event) => {
        if (getTurnState().rulesEnabled === true || isTableReadOnly()) {
          event.preventDefault()
          return
        }
        onDragStart(event, item, entry.name)
      })
      item.addEventListener('click', () => {
        if (isTableReadOnly()) return
        if (canPlayWish && card) {
          onPlaySideboardCard(card)
          return
        }
        if (!turnState.rulesEnabled) void onMoveCard(entry.name, 50, 50)
      })

      const image = document.createElement('img')
      image.src = sanitizeCardImageUrl(entry.imageUrl)
      image.alt = ''
      const nameEl = document.createElement('span')
      nameEl.className = 'sideboard-card-name'
      nameEl.textContent = entry.name
      const quantityEl = document.createElement('span')
      quantityEl.className = 'sideboard-card-quantity'
      quantityEl.textContent = `${entry.quantity}x`
      item.append(image, nameEl, quantityEl)
      cardPreview.attach(item, entry.imageUrl, entry.name)
      wrapper.append(item)

      const actions = document.createElement('div')
      actions.className = 'sideboard-card-actions'

      if (canPlayWish && card) {
        const playBtn = document.createElement('button')
        playBtn.type = 'button'
        playBtn.className = 'sideboard-action-button sideboard-play-button'
        playBtn.textContent = /\bLand\b/i.test(card.type_line) && !card.rulesSpell ? 'Play' : 'Cast'
        playBtn.addEventListener('click', () => onPlaySideboardCard(card))
        actions.append(playBtn)
      }

      if (editable) {
        const isCompanion = Boolean(card?.keywords?.some((kw: string) => kw.toLocaleLowerCase('en') === 'companion'))
        if (isCompanion) {
          const compBtn = document.createElement('button')
          compBtn.type = 'button'
          compBtn.className = 'sideboard-action-button'
          compBtn.title = `Reveal ${entry.name} as your Companion`
          compBtn.textContent = 'Companion'
          compBtn.addEventListener('click', () => {
            void runSideboardMutation(
              { action: 'setCompanion', ...(card ? { cardId: card.id } : { name: entry.name }) },
              `Declaring ${entry.name} as Companion...`,
              `${entry.name} declared as your Companion.`,
            )
          })
          actions.append(compBtn)
        }

        const removeBtn = document.createElement('button')
        removeBtn.type = 'button'
        removeBtn.className = 'sideboard-action-button sideboard-remove-button'
        removeBtn.title = `Remove one ${entry.name} from sideboard`
        removeBtn.textContent = 'Remove'
        removeBtn.addEventListener('click', () => {
          void runSideboardMutation(
            { action: 'remove', ...(card ? { cardId: card.id } : { name: entry.name }) },
            `Removing ${entry.name}...`,
            `Removed ${entry.name} from your sideboard.`,
          )
        })
        actions.append(removeBtn)
      }

      if (actions.childElementCount > 0) wrapper.append(actions)
      list.append(wrapper)
    }
  }

  return {
    render,
    isOpen: () => open,
    setOpen: (next: boolean) => {
      open = next
      drawer.hidden = !open
      toggle.setAttribute('aria-expanded', String(open))
    },
  }
}
