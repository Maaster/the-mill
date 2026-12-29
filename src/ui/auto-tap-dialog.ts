import type { SeatSnapshot, ServerResponse, TurnState } from '../models.ts'
import type { CardInspectData } from '../domain/card-inspect-model.ts'
import { findCardAcrossSeats, sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { TableSocket } from '../services/socket.ts'
import { attachCardViewPreview, resolveCardImageUrl } from './card-view.ts'
import { attachDialogHideControl, type DialogGalleryContext } from './decision-dialog-chrome.ts'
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
  attach(
    element: HTMLElement,
    imageUrl: string,
    name: string,
    getInspectData?: () => CardInspectData | null,
  ): void
  clearWithin(container: HTMLElement): void
  refresh(): void
}

export function createAutoTapDialogController(
  doc: Document,
  cardPreview?: AutoTapCardPreview,
  galleryContext?: DialogGalleryContext,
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
  const hideCtrl = attachDialogHideControl(
    doc,
    dialog,
    () => titleEl.textContent ?? 'Choose lands to tap',
    {
      cardPreview,
      onSupersede: () => finish(null),
    },
  )
  closeBtn.parentElement?.insertBefore(hideCtrl.hideButton, closeBtn)

  function finish(result: AutoTapSelection[] | null): void {
    const resolve = activeResolve
    activeResolve = null
    hideCtrl.clearHidden()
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
        if (source.imageUrl) {
          const seats = galleryContext?.getSeats() ?? []
          const found = seats.length > 0 ? findCardAcrossSeats(seats, source.cardId) : null
          attachCardViewPreview({
            element: row,
            cardPreview,
            imageUrl: source.imageUrl,
            name: source.name,
            inspectCard: found?.card ?? {
              id: source.cardId,
              name: source.name,
              type_line: 'Land',
              imageUrl: source.imageUrl,
            },
            seats: galleryContext?.getSeats,
            turnState: galleryContext?.getTurnState,
            getSeatDisplayName: galleryContext?.getSeatDisplayName,
            zoneLabel: found?.zone ?? 'battlefield',
          })
        }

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

      hideCtrl.clearHidden()
      hideCtrl.supersedeOthers()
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
  galleryContext?: DialogGalleryContext
}

export function createPaymentDialogs(deps: PaymentDialogsDeps) {
  const { socket, showTableNotice, galleryContext } = deps

  const wardPaymentDialog = document.createElement('dialog')
  wardPaymentDialog.className = 'deck-dialog combat-choice-dialog rules-cast-dialog unified-decision-dialog'
  wardPaymentDialog.setAttribute('aria-modal', 'true')
  const panel = document.createElement('section')
  panel.className = 'deck-dialog-panel'
  const header = document.createElement('header')
  header.className = 'deck-dialog-heading'
  const heading = document.createElement('div')
  const eyebrow = document.createElement('span')
  eyebrow.className = 'eyebrow'
  eyebrow.textContent = 'DECISION'
  const wardPaymentTitle = document.createElement('h2')
  wardPaymentTitle.id = 'ward-payment-title'
  wardPaymentTitle.textContent = 'Ward payment'
  wardPaymentDialog.setAttribute('aria-labelledby', wardPaymentTitle.id)
  heading.append(eyebrow, wardPaymentTitle)
  const headerActions = document.createElement('div')
  headerActions.className = 'dialog-header-actions'
  const wardHideCtrl = attachDialogHideControl(
    document,
    wardPaymentDialog,
    () => wardPaymentTitle.textContent ?? 'Ward payment',
    { cardPreview: galleryContext?.cardPreview },
  )
  headerActions.append(wardHideCtrl.hideButton)
  header.append(heading, headerActions)

  const wardPaymentPrompt = document.createElement('p')
  wardPaymentPrompt.className = 'rules-cast-prompt'
  const wardCardFeature = document.createElement('div')
  wardCardFeature.className = 'unified-feature-card-box'
  wardCardFeature.hidden = true
  const wardPaymentStatus = document.createElement('output')
  wardPaymentStatus.className = 'deck-action-status'
  const wardActions = document.createElement('div')
  wardActions.className = 'rules-cast-targets'
  const wardPayButton = document.createElement('button')
  wardPayButton.type = 'button'
  wardPayButton.className = 'rules-activate-continue'
  wardPayButton.textContent = 'Pay Ward cost'
  const wardDeclineButton = document.createElement('button')
  wardDeclineButton.type = 'button'
  wardDeclineButton.className = 'rules-cast-target'
  wardDeclineButton.textContent = 'Decline — counter the spell'
  wardActions.append(wardPayButton, wardDeclineButton)
  panel.append(
    header,
    wardPaymentPrompt,
    wardCardFeature,
    wardActions,
    wardPaymentStatus,
  )
  wardPaymentDialog.append(panel)
  document.body.append(wardPaymentDialog)
  wardPaymentDialog.addEventListener('cancel', (event) => event.preventDefault())

  let activeWardSpellId: string | null = null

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
        activeWardSpellId = null
        wardHideCtrl.clearHidden()
        galleryContext?.cardPreview?.clearWithin(wardCardFeature)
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
      if (activeWardSpellId !== wardPayment.targetStackObjectId) {
        activeWardSpellId = wardPayment.targetStackObjectId
        wardHideCtrl.clearHidden()
      }
      const targetSpell = (turnState.stack ?? [])
        .find((item) => item.id === wardPayment.targetStackObjectId)
      wardPaymentPrompt.textContent = `Pay ${wardPayment.amount} generic mana to prevent Ward from countering ${targetSpell?.label ?? 'the spell'}?`
      wardPaymentStatus.textContent = ''
      galleryContext?.cardPreview?.clearWithin(wardCardFeature)
      const spellSnap = targetSpell?.cardSnapshot
      if (spellSnap?.imageUrl) {
        const seats = galleryContext?.getSeats() ?? []
        const controllerSeat = seats.find((s) => s.id === targetSpell?.controllerSeatId)
        const ownerName = controllerSeat && galleryContext?.getSeatDisplayName
          ? galleryContext.getSeatDisplayName(controllerSeat)
          : undefined
        const imgUrl = resolveCardImageUrl(spellSnap)
        const img = document.createElement('img')
        img.src = sanitizeCardImageUrl(imgUrl)
        img.alt = spellSnap.name
        const meta = document.createElement('div')
        meta.className = 'unified-feature-card-meta'
        const nameEl = document.createElement('span')
        nameEl.className = 'unified-feature-card-name'
        nameEl.textContent = spellSnap.name
        const subEl = document.createElement('span')
        subEl.className = 'unified-feature-card-sub'
        subEl.textContent = [ownerName, 'Stack'].filter(Boolean).join(' · ')
        meta.append(nameEl, subEl)
        wardCardFeature.replaceChildren(img, meta)
        wardCardFeature.hidden = false
        attachCardViewPreview({
          element: wardCardFeature,
          cardPreview: galleryContext?.cardPreview,
          imageUrl: imgUrl,
          name: spellSnap.name,
          inspectCard: spellSnap,
          seats: galleryContext?.getSeats,
          turnState: () => turnState,
          getSeatDisplayName: galleryContext?.getSeatDisplayName,
          zoneLabel: 'stack',
        })
      } else {
        wardCardFeature.replaceChildren()
        wardCardFeature.hidden = true
      }
      const manaTotal = Object.values(ownedSeat?.manaCounters ?? {}).reduce((total, amount) => total + amount, 0)
      wardPayButton.disabled = !socket.connected || manaTotal < wardPayment.amount
      wardDeclineButton.disabled = !socket.connected
      if (!wardPaymentDialog.open && !wardHideCtrl.isTemporarilyHidden()) {
        wardHideCtrl.supersedeOthers()
        wardPaymentDialog.showModal()
      }
    } else {
      activeWardSpellId = null
      wardHideCtrl.clearHidden()
      galleryContext?.cardPreview?.clearWithin(wardCardFeature)
      if (wardPaymentDialog.open) {
        wardPaymentDialog.close()
      }
    }
  }

  function destroy(): void {
    wardHideCtrl.clearHidden()
    galleryContext?.cardPreview?.clearWithin(wardCardFeature)
    if (wardPaymentDialog.open && typeof wardPaymentDialog.close === 'function') {
      wardPaymentDialog.close()
    }
    wardPaymentDialog.removeAttribute('open')
    wardPaymentDialog.remove()
  }

  return { sync, destroy }
}
