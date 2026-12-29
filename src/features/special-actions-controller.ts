// CR 116.2 special actions controller:
// - Unified `take-special-action` emitter with automatic land auto-tap retry
// - HUD special-action bar (#special-actions-bar) for Leonin Arbiter, Quenchable Fire,
//   Guardian Angel, and Camouflage
// - Camouflage Declare Blockers pile-division dialog (#camouflage-piles-dialog)

import type {
  BattlefieldCard,
  LandManaAbilityOption,
  SeatSnapshot,
  ServerResponse,
  TakeSpecialActionPayload,
  TurnState,
} from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { createAutoTapDialogController } from '../ui/auto-tap-dialog.ts'
import {
  attachCardViewPreview,
  createCardImageElement,
  formatCardStatsMeta,
  resolveCardImageUrl,
} from '../ui/card-view.ts'
import { attachDialogHideControl, type DialogGalleryContext } from '../ui/decision-dialog-chrome.ts'
import { tryAutoTapForManaCost } from './action-declaration-pipeline.ts'

export type SpecialActionsControllerDeps = {
  doc: Document
  socket: TableSocket
  autoTapDialog: ReturnType<typeof createAutoTapDialogController>
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  getLandManaAbilityChoices: (card: BattlefieldCard | undefined) => LandManaAbilityOption[]
  isLandManaOptionAvailable: (cardId: string, option: LandManaAbilityOption) => boolean
  galleryContext?: DialogGalleryContext
}

function openDialog(dialog: HTMLDialogElement): void {
  if (dialog.open) return
  if (typeof dialog.showModal === 'function') dialog.showModal()
  else if (typeof dialog.show === 'function') dialog.show()
  else dialog.setAttribute('open', '')
}

function closeDialog(dialog: HTMLDialogElement): void {
  if (!dialog.open) return
  if (typeof dialog.close === 'function') dialog.close()
  else dialog.removeAttribute('open')
}

export function createSpecialActionsController(deps: SpecialActionsControllerDeps) {
  const {
    doc,
    socket,
    autoTapDialog,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    getLandManaAbilityChoices,
    isLandManaOptionAvailable,
    galleryContext,
  } = deps

  const specialActionsBar = doc.querySelector<HTMLElement>('#special-actions-bar')!
  const camouflageDialog = doc.querySelector<HTMLDialogElement>('#camouflage-piles-dialog')!
  const camouflageTitle = doc.querySelector<HTMLElement>('#camouflage-piles-title')
  const camouflageForm = doc.querySelector<HTMLFormElement>('#camouflage-piles-form')!
  const camouflageSummary = doc.querySelector<HTMLParagraphElement>('#camouflage-piles-summary')!
  const camouflageList = doc.querySelector<HTMLDivElement>('#camouflage-piles-list')!
  const camouflageStatus = doc.querySelector<HTMLOutputElement>('#camouflage-piles-status')!
  const camouflageCloseButton = doc.querySelector<HTMLButtonElement>('#camouflage-piles-close')!
  const camouflageCancelButton = doc.querySelector<HTMLButtonElement>('#camouflage-piles-cancel')!
  const camouflageSubmitButton = doc.querySelector<HTMLButtonElement>('#camouflage-piles-submit')!

  const camouflageHideCtrl = attachDialogHideControl(
    doc,
    camouflageDialog,
    () => camouflageTitle?.textContent ?? 'Assign Blocker Piles',
    { cardPreview: galleryContext?.cardPreview },
  )
  camouflageCloseButton.parentElement?.insertBefore(camouflageHideCtrl.hideButton, camouflageCloseButton)

  let autoOpenedCamouflageKey: string | null = null
  let isSubmittingCamouflage = false

  function emitSpecialActionWithAutoTap(opts: {
    payload: TakeSpecialActionPayload
    actionName: string
    fallbackError: string
    successMessage: (response: ServerResponse) => string
    allowAutoTap: boolean
  }): void {
    if (!socket.connected) return
    const { payload, actionName, fallbackError, successMessage, allowAutoTap } = opts

    const send = (autoTapAttempted: boolean): void => {
      socket.timeout(5000).emit('take-special-action', payload, (error: Error | null, response: ServerResponse) => {
        if (error) {
          showTableNotice('The table server did not respond.')
          return
        }
        if (!response.ok) {
          const manaCost = response.neededManaCost ?? response.manaShortfall
          if (allowAutoTap && !autoTapAttempted && manaCost) {
            const retryResponse: ServerResponse = response.neededManaCost
              ? response
              : { ...response, neededManaCost: manaCost }
            const started = tryAutoTapForManaCost({
              socket,
              currentSeat: ownedSeat(),
              response: retryResponse,
              actionName,
              autoTapDialog,
              getLandManaAbilityChoices,
              isLandManaOptionAvailable,
              onError: (message) => showTableNotice(message),
              onPausedForChoice: () => showTableNotice('Resolve the mana trigger choice, then retry the special action.'),
              onTapped: () => send(true),
              onCancel: () => {},
            })
            if (started) return
          }
          showTableNotice(response.error ?? fallbackError)
          return
        }
        showTableNotice(successMessage(response), 'success')
      })
    }

    send(false)
  }

  function paySearchLockExemption(cardId?: string, cardName?: string): void {
    emitSpecialActionWithAutoTap({
      payload: cardId ? { kind: 'leonin-arbiter', cardId } : { kind: 'leonin-arbiter' },
      actionName: `Ignore ${cardName ?? 'Leonin Arbiter'} search lock`,
      fallbackError: 'Unable to pay {2} to ignore the search lock.',
      successMessage: (response) =>
        `Paid {2} to ignore ${response.cardName ?? cardName ?? 'Leonin Arbiter'}'s search lock.`,
      allowAutoTap: true,
    })
  }

  function discardCirclingVultures(cardId: string): void {
    emitSpecialActionWithAutoTap({
      payload: { kind: 'circling-vultures', cardId },
      actionName: 'Discard Circling Vultures',
      fallbackError: 'Unable to discard as a special action.',
      successMessage: (response) =>
        `Discarded ${response.cardName ?? 'Circling Vultures'} as a special action.`,
      allowAutoTap: false,
    })
  }

  function payQuenchableFire(entryId?: string, label?: string): void {
    emitSpecialActionWithAutoTap({
      payload: entryId ? { kind: 'quenchable-fire', entryId } : { kind: 'quenchable-fire' },
      actionName: label?.trim() || 'Quenchable Fire',
      fallbackError: 'Unable to pay {U} for Quenchable Fire.',
      successMessage: () => 'Paid {U} for Quenchable Fire.',
      allowAutoTap: true,
    })
  }

  function activateGuardianAngel(actionId?: string, targetName?: string): void {
    emitSpecialActionWithAutoTap({
      payload: actionId ? { kind: 'guardian-angel', actionId } : { kind: 'guardian-angel' },
      actionName: `Guardian Angel (${targetName ?? 'prevent 1 damage'})`,
      fallbackError: 'Unable to pay {1} for Guardian Angel.',
      successMessage: () =>
        `Paid {1} for Guardian Angel to prevent the next 1 damage${targetName ? ` to ${targetName}` : ''}.`,
      allowAutoTap: true,
    })
  }

  function getCamouflageAttackerCount(turnState: TurnState, seatId: number): number {
    return (turnState.attackers ?? []).filter((attack) => attack.defenderSeatId === seatId).length
  }

  function renderCamouflageDialog(turnState: TurnState, mineSeat: SeatSnapshot): number {
    galleryContext?.cardPreview?.clearWithin(camouflageList)
    const pileCount = getCamouflageAttackerCount(turnState, mineSeat.id)
    camouflageSummary.textContent = pileCount > 0
      ? `Divide your blocking creatures into ${pileCount} pile${pileCount === 1 ? '' : 's'} (one per attacking creature). Each pile will be assigned at random to a different attacker.`
      : 'No creatures are attacking you.'
    camouflageStatus.textContent = ''

    const eligibleCreatures = (mineSeat.battlefieldCards ?? []).filter(
      (card) => /\bCreature\b/i.test(card.type_line ?? '') && (card.rotation ?? 0) === 0,
    )

    if (eligibleCreatures.length === 0) {
      const empty = doc.createElement('p')
      empty.className = 'deck-action-status'
      empty.textContent = 'You have no untapped creatures available to block. Confirm to submit empty piles.'
      camouflageList.replaceChildren(empty)
    } else {
      const seats = getSeats()
      const rows = eligibleCreatures.map((creature, index) => {
        const row = doc.createElement('div')
        row.className = 'camouflage-blocker-row unified-divide-row'
        row.dataset.blockerCardId = creature.id

        const info = doc.createElement('span')
        info.className = 'unified-divide-target-info'
        const imgUrl = resolveCardImageUrl(creature)
        info.append(createCardImageElement(doc, {
          imageUrl: imgUrl,
          alt: creature.name,
          className: 'unified-divide-thumb',
        }))

        const selectId = `camouflage-pile-select-${index}`
        const textWrap = doc.createElement('span')
        textWrap.className = 'unified-divide-text'
        const label = doc.createElement('label')
        label.htmlFor = selectId
        label.className = 'unified-divide-name'
        label.textContent = creature.name
        textWrap.append(label)
        const statsMeta = formatCardStatsMeta(creature, { maxKeywords: 2 })
        if (statsMeta) {
          const meta = doc.createElement('span')
          meta.className = 'unified-divide-owner'
          meta.textContent = statsMeta
          textWrap.append(meta)
        }
        info.append(textWrap)

        attachCardViewPreview({
          element: row,
          cardPreview: galleryContext?.cardPreview,
          imageUrl: imgUrl,
          name: creature.name,
          inspectCard: creature,
          seats,
          turnState,
          getSeatDisplayName,
          zoneLabel: `Battlefield · ${getSeatDisplayName(mineSeat)}`,
        })

        const select = doc.createElement('select')
        select.id = selectId
        select.dataset.camouflageBlockerId = creature.id
        select.append(new Option("Don't block", ''))
        for (let pileIndex = 0; pileIndex < pileCount; pileIndex += 1) {
          select.append(new Option(`Pile ${pileIndex + 1}`, String(pileIndex)))
        }

        row.append(info, select)
        return row
      })
      camouflageList.replaceChildren(...rows)
      galleryContext?.cardPreview?.refresh?.()
    }

    camouflageSubmitButton.disabled = !socket.connected || pileCount === 0 || isSubmittingCamouflage
    return pileCount
  }

  function openCamouflageDialog(): void {
    const turnState = getTurnState()
    const mineSeat = ownedSeat()
    if (!mineSeat) return
    const pileCount = renderCamouflageDialog(turnState, mineSeat)
    if (pileCount === 0) return
    camouflageHideCtrl.clearHidden()
    camouflageHideCtrl.supersedeOthers()
    openDialog(camouflageDialog)
  }

  function closeCamouflageDialog(): void {
    camouflageHideCtrl.clearHidden()
    galleryContext?.cardPreview?.clearWithin(camouflageList)
    closeDialog(camouflageDialog)
  }

  camouflageCloseButton.addEventListener('click', closeCamouflageDialog)
  camouflageCancelButton.addEventListener('click', closeCamouflageDialog)

  camouflageForm.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!socket.connected || isSubmittingCamouflage) return
    const turnState = getTurnState()
    const mineSeat = ownedSeat()
    if (!mineSeat) return
    const pileCount = getCamouflageAttackerCount(turnState, mineSeat.id)
    if (pileCount <= 0) {
      camouflageStatus.textContent = 'No creatures are attacking you.'
      return
    }
    const piles: string[][] = Array.from({ length: pileCount }, () => [])
    camouflageList.querySelectorAll<HTMLSelectElement>('select[data-camouflage-blocker-id]').forEach((select) => {
      const blockerId = select.dataset.camouflageBlockerId
      if (!blockerId || select.value === '') return
      const pileIndex = Number(select.value)
      if (Number.isSafeInteger(pileIndex) && pileIndex >= 0 && pileIndex < pileCount) {
        piles[pileIndex].push(blockerId)
      }
    })
    isSubmittingCamouflage = true
    camouflageSubmitButton.disabled = true
    camouflageStatus.textContent = 'Assigning Camouflage blocker piles...'
    socket.timeout(5000).emit(
      'take-special-action',
      { kind: 'camouflage', piles } satisfies TakeSpecialActionPayload,
      (error: Error | null, response: ServerResponse) => {
        isSubmittingCamouflage = false
        if (error) {
          camouflageStatus.textContent = 'The table server did not respond.'
          camouflageSubmitButton.disabled = !socket.connected
          return
        }
        if (!response.ok) {
          camouflageStatus.textContent = response.error ?? 'Unable to assign Camouflage piles.'
          camouflageSubmitButton.disabled = !socket.connected
          return
        }
        closeCamouflageDialog()
        showTableNotice(
          `Assigned Camouflage blocker piles (${response.assigned?.length ?? 0} blocker(s) assigned).`,
          'success',
        )
      },
    )
  })

  function sync(turnState: TurnState, seats: SeatSnapshot[], mineSeat: SeatSnapshot | undefined): void {
    const rulesEnabled = turnState.rulesEnabled === true
    if (!rulesEnabled || !mineSeat || turnState.gameOver === true) {
      specialActionsBar.hidden = true
      specialActionsBar.replaceChildren()
      autoOpenedCamouflageKey = null
      closeCamouflageDialog()
      return
    }

    const buttons: HTMLButtonElement[] = []
    const disabled = !socket.connected
    const hasPendingChoice = Boolean(
      turnState.pendingWardPayment
      || seats.some((seat) =>
        seat.pendingRulesChoice
        || seat.pendingDiscover
        || seat.pendingCascade
        || seat.pendingMadness
        || seat.pendingLandcycling
        || seat.pendingInspection,
      ),
    )
    const priorityActionDisabled = disabled || turnState.prioritySeatId !== mineSeat.id || hasPendingChoice

    for (const exemption of turnState.searchLockExemptions ?? []) {
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'phase-bar-btn'
      button.dataset.specialActionKind = 'leonin-arbiter'
      button.dataset.cardId = exemption.cardId
      button.dataset.testid = 'special-action-leonin-arbiter'
      button.disabled = priorityActionDisabled
      button.textContent = `Pay {2}: Ignore ${exemption.cardName} search lock`
      button.addEventListener('click', () => paySearchLockExemption(exemption.cardId, exemption.cardName))
      buttons.push(button)
    }

    for (const entry of turnState.pendingPayBeforeStepEffects ?? []) {
      if (entry.payerSeatId !== mineSeat.id || entry.paid) continue
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'phase-bar-btn'
      button.dataset.specialActionKind = 'quenchable-fire'
      button.dataset.entryId = entry.id
      button.dataset.testid = 'special-action-quenchable-fire'
      button.disabled = priorityActionDisabled
      button.textContent = entry.label?.trim() || 'Pay {U}: Prevent Quenchable Fire'
      button.addEventListener('click', () => payQuenchableFire(entry.id, entry.label))
      buttons.push(button)
    }

    for (const action of turnState.guardianAngelActions ?? []) {
      if (action.seatId !== mineSeat.id) continue
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'phase-bar-btn'
      button.dataset.specialActionKind = 'guardian-angel'
      button.dataset.actionId = action.id
      button.dataset.testid = 'special-action-guardian-angel'
      button.disabled = priorityActionDisabled
      button.textContent = `Pay {1}: Prevent +1 damage (${action.targetName ?? 'target'})`
      button.addEventListener('click', () => activateGuardianAngel(action.id, action.targetName))
      buttons.push(button)
    }

    const isCamouflagePendingForMe = turnState.step === 'declareBlockers'
      && turnState.camouflageActiveThisTurn === true
      && turnState.blockersFinalized !== true
      && !(turnState.camouflageSubmittedDefenderSeatIds ?? []).includes(mineSeat.id)
      && (turnState.camouflagePendingDefenderSeatIds ?? []).includes(mineSeat.id)
      && getCamouflageAttackerCount(turnState, mineSeat.id) > 0

    if (isCamouflagePendingForMe) {
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'phase-bar-btn'
      button.dataset.specialActionKind = 'camouflage'
      button.dataset.testid = 'special-action-camouflage'
      button.disabled = disabled
      button.textContent = 'Camouflage: Assign Blocker Piles'
      button.addEventListener('click', () => openCamouflageDialog())
      buttons.push(button)

      const key = `${turnState.turnNumber}:${turnState.combatPhaseNumber ?? 0}:${mineSeat.id}`
      if (autoOpenedCamouflageKey !== key && !camouflageDialog.open && !camouflageHideCtrl.isTemporarilyHidden()) {
        autoOpenedCamouflageKey = key
        openCamouflageDialog()
      }
    } else {
      autoOpenedCamouflageKey = null
      closeCamouflageDialog()
    }

    specialActionsBar.hidden = buttons.length === 0
    specialActionsBar.replaceChildren(...buttons)
  }

  return {
    sync,
    paySearchLockExemption,
    discardCirclingVultures,
    payQuenchableFire,
    activateGuardianAngel,
    openCamouflageDialog,
    closeCamouflageDialog,
  }
}
