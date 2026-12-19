import type { SeatSnapshot, ServerResponse, TurnState } from '../models.ts'
import type { socket as SocketInstance } from '../services/socket.ts'

export type PaymentDialogsDeps = {
  socket: typeof SocketInstance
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

  return { sync }
}
