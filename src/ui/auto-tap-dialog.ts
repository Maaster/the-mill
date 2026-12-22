import type { SeatSnapshot, ServerResponse, TurnState } from '../models.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { TableSocket } from '../services/socket.ts'
import {
  addManaToPool,
  canManaPayCost,
  clonePool,
  computeManaShortfall,
  formatNeededManaCost,
  type AutoTapCostFlags,
  type AutoTapSelection,
  type AutoTapSource,
  type ManaPool,
  type NeededManaCost,
} from '../../shared/auto-tap.ts'

type AutoTapDialogRequest = {
  spellName: string
  basePool: ManaPool
  cost: NeededManaCost
  flags: AutoTapCostFlags
  sources: readonly AutoTapSource[]
  suggested: readonly AutoTapSelection[]
}

type AutoTapCardPreview = {
  attach(element: HTMLElement, imageUrl: string, name: string): void
  clearWithin(container: HTMLElement): void
  refresh(): void
}

export function createAutoTapDialogController(
  doc: Document,
  cardPreview?: AutoTapCardPreview,
) {
  const dialog = doc.querySelector<HTMLDialogElement>('#auto-tap-dialog')!
  const titleEl = doc.querySelector<HTMLElement>('#auto-tap-title')!
  const summaryEl = doc.querySelector<HTMLElement>('#auto-tap-summary')!
  const listEl = doc.querySelector<HTMLElement>('#auto-tap-sources')!
  const autoPickBtn = doc.querySelector<HTMLButtonElement>('#auto-tap-autopick')!
  const confirmBtn = doc.querySelector<HTMLButtonElement>('#auto-tap-confirm')!
  const cancelBtn = doc.querySelector<HTMLButtonElement>('#auto-tap-cancel')!
  const closeBtn = doc.querySelector<HTMLButtonElement>('#auto-tap-close')!

  let activeResolve: ((selections: AutoTapSelection[] | null) => void) | null = null

  function finish(result: AutoTapSelection[] | null): void {
    const resolve = activeResolve
    activeResolve = null
    cardPreview?.clearWithin(listEl)
    if (dialog.open && typeof dialog.close === 'function') dialog.close()
    dialog.removeAttribute('open')
    resolve?.(result)
  }

  cancelBtn.addEventListener('click', () => finish(null))
  closeBtn.addEventListener('click', () => finish(null))
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    finish(null)
  })

  function open(request: AutoTapDialogRequest): Promise<AutoTapSelection[] | null> {
    if (activeResolve) finish(null)
    return new Promise((resolve) => {
      activeResolve = resolve
      const chosenByCardId = new Map<string, AutoTapSelection>()

      titleEl.textContent = `Tap lands for ${request.spellName}`

      const currentPool = (): ManaPool => {
        let pool = clonePool(request.basePool)
        for (const sel of chosenByCardId.values()) {
          pool = addManaToPool(pool, sel.colors)
        }
        return pool
      }

      const refreshState = (): void => {
        const pool = currentPool()
        const paid = canManaPayCost(pool, request.cost, request.flags)
        const shortfall = computeManaShortfall(pool, request.cost, request.flags)
        summaryEl.textContent = paid
          ? `Ready to cast (${chosenByCardId.size} ${chosenByCardId.size === 1 ? 'source' : 'sources'} selected)`
          : `Still need: ${formatNeededManaCost(shortfall)}`
        summaryEl.dataset.ready = String(paid)
        confirmBtn.disabled = !paid

        listEl.querySelectorAll<HTMLElement>('[data-autotap-card-id]').forEach((row) => {
          const cardId = row.dataset.autotapCardId ?? ''
          const active = chosenByCardId.get(cardId)
          row.classList.toggle('is-selected', Boolean(active))
          row.querySelectorAll<HTMLButtonElement>('[data-autotap-option-index]').forEach((btn) => {
            const idx = Number(btn.dataset.autotapOptionIndex)
            const isSelected = active?.manaOptionIndex === idx
            btn.classList.toggle('is-selected', isSelected)
            btn.setAttribute('aria-pressed', String(isSelected))
          })
        })
      }

      cardPreview?.clearWithin(listEl)
      const rows = request.sources.map((source) => {
        const row = doc.createElement('div')
        row.className = 'auto-tap-source-row'
        row.dataset.autotapCardId = source.cardId
        row.dataset.testid = `auto-tap-source-${source.cardId}`

        const thumb = doc.createElement('img')
        thumb.className = 'auto-tap-source-thumb'
        thumb.src = sanitizeCardImageUrl(source.imageUrl)
        thumb.alt = source.name
        thumb.draggable = false
        if (source.imageUrl) cardPreview?.attach(row, source.imageUrl, source.name)

        const name = doc.createElement('span')
        name.className = 'auto-tap-source-name'
        name.textContent = source.name

        const buttonsWrap = doc.createElement('div')
        buttonsWrap.className = 'auto-tap-source-options'

        for (const opt of source.options) {
          const btn = doc.createElement('button')
          btn.type = 'button'
          btn.className = 'auto-tap-mana-btn'
          btn.dataset.autotapOptionIndex = String(opt.manaOptionIndex)
          btn.dataset.manaColor = opt.colors[0] ?? 'colorless'
          btn.textContent = opt.label
          btn.setAttribute('aria-pressed', 'false')
          btn.setAttribute('aria-label', `Tap ${source.name} for ${opt.label}`)
          btn.addEventListener('click', () => {
            const existing = chosenByCardId.get(source.cardId)
            if (existing?.manaOptionIndex === opt.manaOptionIndex) {
              chosenByCardId.delete(source.cardId)
            } else {
              chosenByCardId.set(source.cardId, {
                cardId: source.cardId,
                manaOptionIndex: opt.manaOptionIndex,
                colors: opt.colors,
              })
            }
            refreshState()
          })
          buttonsWrap.append(btn)
        }

        if (source.options.length === 1) {
          row.classList.add('is-single-option')
          row.addEventListener('click', (event) => {
            if ((event.target as HTMLElement).closest('button')) return
            const opt = source.options[0]
            if (chosenByCardId.has(source.cardId)) {
              chosenByCardId.delete(source.cardId)
            } else {
              chosenByCardId.set(source.cardId, {
                cardId: source.cardId,
                manaOptionIndex: opt.manaOptionIndex,
                colors: opt.colors,
              })
            }
            refreshState()
          })
        }

        row.append(thumb, name, buttonsWrap)
        return row
      })

      listEl.replaceChildren(...rows)
      cardPreview?.refresh()
      refreshState()

      autoPickBtn.onclick = () => {
        chosenByCardId.clear()
        for (const sel of request.suggested) {
          chosenByCardId.set(sel.cardId, sel)
        }
        refreshState()
      }

      confirmBtn.onclick = () => {
        if (confirmBtn.disabled) return
        finish([...chosenByCardId.values()])
      }

      if (!dialog.open) dialog.showModal()
    })
  }

  function destroy(): void {
    finish(null)
    listEl.replaceChildren()
  }

  return { open, destroy }
}

export type PaymentDialogsDeps = {
  socket: TableSocket
  showTableNotice: (message: string, state?: 'error' | 'success') => void
}

export function createPaymentDialogs(deps: PaymentDialogsDeps) {
  const { socket, showTableNotice } = deps

  const wardPaymentDialog = document.createElement('dialog')
  wardPaymentDialog.className = 'rules-cast-dialog'
  wardPaymentDialog.setAttribute('aria-modal', 'true')
  const wardPaymentTitle = document.createElement('h2')
  wardPaymentTitle.id = 'ward-payment-title'
  wardPaymentTitle.textContent = 'Ward payment'
  wardPaymentDialog.setAttribute('aria-labelledby', wardPaymentTitle.id)
  const wardPaymentPrompt = document.createElement('p')
  const wardPaymentStatus = document.createElement('output')
  const wardPayButton = document.createElement('button')
  wardPayButton.type = 'button'
  wardPayButton.textContent = 'Pay Ward cost'
  const wardDeclineButton = document.createElement('button')
  wardDeclineButton.type = 'button'
  wardDeclineButton.textContent = 'Decline — counter the spell'
  wardPaymentDialog.append(
    wardPaymentTitle,
    wardPaymentPrompt,
    wardPaymentStatus,
    wardPayButton,
    wardDeclineButton,
  )
  document.body.append(wardPaymentDialog)
  wardPaymentDialog.addEventListener('cancel', (event) => event.preventDefault())

  function chooseWardPayment(pay: boolean): void {
    if (!socket.connected) return
    wardPayButton.disabled = true
    wardDeclineButton.disabled = true
    socket.timeout(5000).emit('resolve-ward-payment', pay, (error: Error | null, response: ServerResponse) => {
      if (error) {
        wardPaymentStatus.textContent = 'The table server did not respond.'
        wardPayButton.disabled = false
        wardDeclineButton.disabled = false
      } else if (!response.ok) {
        wardPaymentStatus.textContent = response.error ?? 'Unable to resolve the Ward payment.'
        wardPayButton.disabled = false
        wardDeclineButton.disabled = false
      } else {
        wardPaymentDialog.close()
        showTableNotice(pay ? 'Ward cost paid.' : `${response.counteredCardName ?? 'The spell'} was countered by Ward.`, 'success')
      }
    })
  }

  wardPayButton.addEventListener('click', () => chooseWardPayment(true))
  wardDeclineButton.addEventListener('click', () => chooseWardPayment(false))

  function sync(turnState: TurnState, ownedSeat: SeatSnapshot | undefined): void {
    const wardPayment = turnState.pendingWardPayment
    const showingWardPayment = Boolean(wardPayment && ownedSeat?.id === wardPayment.payerSeatId)
    if (showingWardPayment && wardPayment) {
      const targetSpell = (turnState.stack ?? [])
        .find((item) => item.id === wardPayment.targetStackObjectId)
      wardPaymentPrompt.textContent = `Pay ${wardPayment.amount} generic mana to prevent Ward from countering ${targetSpell?.label ?? 'the spell'}?`
      wardPaymentStatus.textContent = ''
      const manaTotal = Object.values(ownedSeat?.manaCounters ?? {}).reduce((total, amount) => total + amount, 0)
      wardPayButton.disabled = !socket.connected || manaTotal < wardPayment.amount
      wardDeclineButton.disabled = !socket.connected
      if (!wardPaymentDialog.open) wardPaymentDialog.showModal()
    } else if (wardPaymentDialog.open) {
      wardPaymentDialog.close()
    }
  }

  function destroy(): void {
    if (wardPaymentDialog.open && typeof wardPaymentDialog.close === 'function') {
      wardPaymentDialog.close()
    }
    wardPaymentDialog.removeAttribute('open')
    wardPaymentDialog.remove()
  }

  return { sync, destroy }
}
