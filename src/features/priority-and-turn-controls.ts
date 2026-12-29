import type {
  PriorityPassTargetPhase,
  RulesStackObject,
  SeatSnapshot,
  ServerResponse,
  TurnState,
} from '../models.ts'
import { players } from '../domain/card-lookup.ts'
import type { TableSocket } from '../services/socket.ts'
import {
  AUTO_PASS_STORAGE_KEY,
  getSeatDisplayName,
  type TableStore,
} from '../state/table-store.ts'
import { getPhaseLabel, mapTurnStepToPhase, type PhaseOverviewId, updatePhaseTrack } from '../ui/phase-bar.ts'
import { dismissTemporarilyHiddenDialogs, type DialogGalleryContext } from '../ui/decision-dialog-chrome.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'
import { getClientStartGameReadiness } from '../ui/table-view-model.ts'
import { createPaymentDialogs } from '../ui/auto-tap-dialog.ts'
import { renderRingStatus } from '../ui/table-hud.ts'

export type PriorityAndTurnControlsDeps = {
  socket: TableSocket
  store: TableStore
  promptDialog: PromptDialog
  stackPanelController: {
    render(stack: RulesStackObject[], seats: SeatSnapshot[], tablePlayers: typeof players, rulesEnabled: boolean): void
  }
  judgeDrawer: {
    isOpen(): boolean
    setOpen(open: boolean): void
  }
  applyTwoPlayerFocusView: () => void
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  onSyncSpecialActions?: (turnState: TurnState, seats: SeatSnapshot[], mineSeat: SeatSnapshot | undefined) => void
  galleryContext?: DialogGalleryContext
}

export function createPriorityAndTurnControls(deps: PriorityAndTurnControlsDeps) {
  const {
    socket, store, promptDialog, stackPanelController,
    judgeDrawer, applyTwoPlayerFocusView, showTableNotice, onSyncSpecialActions, galleryContext,
  } = deps

  const turnStatusPill = document.querySelector<HTMLElement>('.turn-status-pill')!
  const phaseTrack = document.querySelector<HTMLElement>('#phase-track')!
  const startGameButton = document.querySelector<HTMLButtonElement>('#start-game')!
  const turnNumberLabel = document.querySelector<HTMLElement>('#turn-number')!
  const turnPlayerLabel = document.querySelector<HTMLElement>('#turn-player')!
  const turnStepLabel = document.querySelector<HTMLElement>('#turn-step')!
  const turnStackLabel = document.querySelector<HTMLElement>('#turn-stack')!
  const toggleCombatRulesButton = document.querySelector<HTMLButtonElement>('#toggle-combat-rules')!
  const advanceCombatStepButton = document.querySelector<HTMLButtonElement>('#advance-combat-step')!
  const undoLastActionButton = document.querySelector<HTMLButtonElement>('#undo-last-action')
  const orderCombatBlockersButton = document.querySelector<HTMLButtonElement>('#order-combat-blockers')!
  const endTurnButton = document.querySelector<HTMLButtonElement>('#end-turn')!
  const passTurnButton = document.querySelector<HTMLButtonElement>('#pass-turn')!
  const toggleAutoPassButton = document.querySelector<HTMLButtonElement>('#toggle-auto-pass')!
  const cancelPhaseSkipButton = document.querySelector<HTMLButtonElement>('#cancel-phase-skip')!
  const phaseActionMenu = document.querySelector<HTMLDivElement>('#phase-action-menu')!
  const phaseMenuUntilButton = document.querySelector<HTMLButtonElement>('#phase-menu-until')!
  const phaseMenuEndTurnButton = document.querySelector<HTMLButtonElement>('#phase-menu-end-turn')!
  const phaseMenuCancelSkipButton = document.querySelector<HTMLButtonElement>('#phase-menu-cancel-skip')!

  const paymentDialogs = createPaymentDialogs({ socket, showTableNotice, galleryContext })

  function closePhaseActionMenu(): void {
    phaseActionMenu.hidden = true
    delete phaseMenuUntilButton.dataset.targetPhase
  }

  function setPriorityPassTarget(targetPhase: PriorityPassTargetPhase | null): void {
    if (!socket.connected || store.isTableReadOnly()) return
    closePhaseActionMenu()
    socket.timeout(5000).emit(
      'set-priority-pass-target',
      { targetPhase },
      (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to update phase skip.')
        else if (targetPhase) {
          const label = getPhaseLabel(targetPhase)
          showTableNotice(
            targetPhase === 'endOfTurn'
              ? 'Passing your priority through end of turn.'
              : `Passing your priority until ${label}.`,
            'success',
          )
        } else {
          showTableNotice('Phase skip cancelled.', 'success')
        }
      },
    )
  }

  function openPhaseActionMenu(anchor: HTMLElement, phaseId: PhaseOverviewId, isEndActive: boolean): void {
    const mine = store.ownedSeat()
    const turnState = store.getTurnState()
    if (!mine || !socket.connected || store.isTableReadOnly()) return
    const activeTarget = mine.priorityPassTarget
      && mine.priorityPassTarget.turnNumber === turnState.turnNumber
      && mine.priorityPassTarget.activeSeatId === turnState.activeSeatId
      ? mine.priorityPassTarget
      : null

    if (isEndActive) {
      phaseMenuUntilButton.hidden = true
      delete phaseMenuUntilButton.dataset.targetPhase
    } else {
      phaseMenuUntilButton.hidden = false
      phaseMenuUntilButton.dataset.targetPhase = phaseId
      const isMyTurn = turnState.activeSeatId === mine.id
      phaseMenuUntilButton.textContent = isMyTurn
        ? `Fast-forward to ${getPhaseLabel(phaseId)}`
        : `Pass priority until ${getPhaseLabel(phaseId)}`
    }

    phaseMenuEndTurnButton.textContent = turnState.activeSeatId === mine.id
      ? 'End turn (pass all priority)'
      : 'Pass through end of turn'

    if (activeTarget) {
      phaseMenuCancelSkipButton.hidden = false
      phaseMenuCancelSkipButton.textContent = `Cancel skip (${getPhaseLabel(activeTarget.targetPhase)})`
    } else {
      phaseMenuCancelSkipButton.hidden = true
    }

    phaseActionMenu.hidden = false
    const anchorRect = anchor.getBoundingClientRect()
    const menuRect = phaseActionMenu.getBoundingClientRect()
    const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - menuRect.width - 8))
    const preferredTop = anchorRect.top - menuRect.height - 6
    const top = preferredTop >= 8 ? preferredTop : Math.min(window.innerHeight - menuRect.height - 8, anchorRect.bottom + 6)
    phaseActionMenu.style.left = `${Math.round(left)}px`
    phaseActionMenu.style.top = `${Math.round(top)}px`
  }

  let lastBlockerCorrectionShown = false

  function renderTurnIndicator(): void {
    const tableSeats = store.getSeats()
    const turnState = store.getTurnState()
    const activeSeat = tableSeats.find((seat) => seat.id === turnState.activeSeatId)
    const prioritySeat = tableSeats.find((seat) => seat.id === turnState.prioritySeatId)
    const monarchSeat = tableSeats.find((seat) => seat.id === turnState.monarchSeatId)
    const rulesEnabled = turnState.rulesEnabled === true
    const isReadOnly = store.isTableReadOnly()
    const mineSeat = store.ownedSeat()

    paymentDialogs.sync(turnState, isReadOnly ? undefined : mineSeat)
    onSyncSpecialActions?.(turnState, tableSeats, isReadOnly ? undefined : mineSeat)

    const stepLabel = turnState.step
      ? turnState.step.replace(/([A-Z])/g, ' $1').replace(/^./, (character) => character.toLocaleUpperCase('en'))
      : ''
    const inOpeningHandPhase = turnState.gameStarted === true && turnState.mulliganWindowOpen === true
    const inPregameChoices = turnState.pregameStatus?.active === true
    const startReadiness = getClientStartGameReadiness(tableSeats, turnState, players)
    startGameButton.hidden = turnState.gameStarted === true || inPregameChoices
    startGameButton.disabled = isReadOnly || !socket.connected || !mineSeat || !startReadiness.canStart
    startGameButton.title = !socket.connected
      ? 'Reconnect to start the game.'
      : !mineSeat
        ? 'Take a seat before starting the game.'
        : startReadiness.reason ?? 'Shuffle decks, deal 7-card opening hands, and begin mulligans.'

    const playerTurnCount = turnState.activeSeatId !== null
      ? (turnState as { turnsTakenBySeatId?: Record<string | number, number> }).turnsTakenBySeatId?.[turnState.activeSeatId]
      : undefined
    const hasPlayerTurn = typeof playerTurnCount === 'number' && Number.isSafeInteger(playerTurnCount) && playerTurnCount > 0
    turnNumberLabel.textContent = inOpeningHandPhase
      ? 'OPENING HANDS'
      : inPregameChoices
        ? 'PREGAME'
        : hasPlayerTurn
          ? `TURN ${turnState.turnNumber} · R${playerTurnCount}`
          : `TURN ${turnState.turnNumber}`
    turnNumberLabel.title = !inOpeningHandPhase && !inPregameChoices && hasPlayerTurn
      ? `Player turn ${playerTurnCount} (overall turn ${turnState.turnNumber})`
      : ''
    renderRingStatus(tableSeats, turnState)
    const controllingPlayer = tableSeats.find((seat) =>
      seat.id === turnState.controlledPlayerTurn?.controllerSeatId)
    const isControlledTurn = turnState.controlledPlayerTurn?.targetSeatId === activeSeat?.id
    turnPlayerLabel.textContent = turnState.gameOver
      ? turnState.winnerSeatId !== null && turnState.winnerSeatId !== undefined
        ? `${getSeatDisplayName(tableSeats.find((seat) => seat.id === turnState.winnerSeatId) ?? { id: turnState.winnerSeatId, playerName: null })} won`
        : 'Game over'
      : inOpeningHandPhase
        ? 'Mulligan or Keep'
        : inPregameChoices
          ? 'Pregame actions'
          : activeSeat
            ? `${getSeatDisplayName(activeSeat) === 'You' ? 'Your' : `${getSeatDisplayName(activeSeat)}'s`} turn${isControlledTurn && controllingPlayer
              ? ` (controlled by ${getSeatDisplayName(controllingPlayer)})`
              : ''}`
            : turnState.activeSeatId !== null && !socket.connected ? 'Reconnecting...' : 'Waiting for a player'
    turnStepLabel.textContent = rulesEnabled && !inOpeningHandPhase && !inPregameChoices
      ? `${stepLabel}${turnState.dayNight ? ` · ${turnState.dayNight === 'day' ? 'Day' : 'Night'}` : ''}${monarchSeat ? ` · Monarch: ${getSeatDisplayName(monarchSeat)}` : ''}${prioritySeat ? ` · Priority: ${getSeatDisplayName(prioritySeat)}` : ''}`
      : ''
    const stack = turnState.stack ?? []
    turnStackLabel.hidden = !rulesEnabled || stack.length === 0
    turnStackLabel.textContent = stack.length > 0
      ? `STACK ${stack.length}: ${stack.at(-1)?.label ?? 'Resolving'}`
      : ''
    turnStackLabel.title = stack.map((item, index) => `${index + 1}. ${item.label}`).join('\n')
    const needsBlockerFix = Boolean(rulesEnabled && turnState.step === 'declareBlockers' && turnState.blockerCorrectionRequired === true && prioritySeat?.isMine)
    if (needsBlockerFix && !lastBlockerCorrectionShown) {
      showTableNotice('Illegal block declaration: a creature with menace must be blocked by two or more creatures. Adjust your blockers before passing.')
    }
    lastBlockerCorrectionShown = needsBlockerFix
    toggleCombatRulesButton.textContent = rulesEnabled ? 'Rules: On' : 'Rules: Off'
    toggleCombatRulesButton.classList.toggle('is-active', rulesEnabled)
    toggleCombatRulesButton.disabled = isReadOnly || !socket.connected || !mineSeat
    turnStatusPill.classList.toggle('is-your-turn', activeSeat?.isMine === true)
    turnStatusPill.classList.toggle('has-priority', rulesEnabled && prioritySeat?.isMine === true)

    const canUsePriorityControls = !isReadOnly && rulesEnabled && Boolean(mineSeat) && !mineSeat?.isEliminated
      && turnState.gameOver !== true && !inOpeningHandPhase && !inPregameChoices
    const activePassTarget = mineSeat?.priorityPassTarget
      && mineSeat.priorityPassTarget.turnNumber === turnState.turnNumber
      && mineSeat.priorityPassTarget.activeSeatId === turnState.activeSeatId
      ? mineSeat.priorityPassTarget : null

    updatePhaseTrack(phaseTrack, turnState, {
      canInteract: socket.connected && !isReadOnly && canUsePriorityControls,
      isMyTurn: Boolean(mineSeat && turnState.activeSeatId === mineSeat.id),
      passTarget: activePassTarget,
    })

    const autoPassOn = mineSeat?.autoPassEnabled === true
    toggleAutoPassButton.hidden = !rulesEnabled || inOpeningHandPhase || inPregameChoices
    toggleAutoPassButton.disabled = isReadOnly || !socket.connected || !mineSeat || turnState.gameOver === true
    toggleAutoPassButton.classList.toggle('is-active', autoPassOn)
    toggleAutoPassButton.setAttribute('aria-pressed', String(autoPassOn))
    toggleAutoPassButton.textContent = autoPassOn ? 'Auto-pass: On' : 'Auto-pass: Off'
    toggleAutoPassButton.title = autoPassOn
      ? 'Automatically passing priority when you have no legal plays. Click to turn off (bluff / hold priority).'
      : 'Manual priority passing (no info leaked / bluff mode). Click to enable auto-pass.'

    passTurnButton.hidden = !rulesEnabled || !mineSeat || mineSeat.isEliminated || turnState.gameOver === true || inOpeningHandPhase || inPregameChoices
    passTurnButton.disabled = isReadOnly || !socket.connected || !canUsePriorityControls
    const passingTurn = activePassTarget?.targetPhase === 'endOfTurn'
    passTurnButton.classList.toggle('is-active', passingTurn)
    passTurnButton.textContent = passingTurn ? 'Passing turn ×' : activeSeat?.isMine ? 'Pass turn' : 'Pass until next turn'

    cancelPhaseSkipButton.hidden = !canUsePriorityControls || !activePassTarget || passingTurn
    cancelPhaseSkipButton.disabled = isReadOnly
    if (activePassTarget && !passingTurn) {
      cancelPhaseSkipButton.textContent = `Skip → ${getPhaseLabel(activePassTarget.targetPhase)} ×`
      cancelPhaseSkipButton.title = `Passing your priority until ${getPhaseLabel(activePassTarget.targetPhase)}. Click to cancel.`
    }

    stackPanelController.render(stack, tableSeats, players, rulesEnabled)
    applyTwoPlayerFocusView()
    advanceCombatStepButton.hidden = !rulesEnabled || inOpeningHandPhase || inPregameChoices
    const resolvingDamage = rulesEnabled
      && ['combatDamage', 'firstStrikeDamage'].includes(turnState.step ?? '')
      && !turnState.damageResolved
    const hasPendingLibraryOrSearch = Boolean(
      mineSeat?.pendingLandcycling
      || mineSeat?.pendingInspection
      || mineSeat?.pendingDiscover
      || mineSeat?.pendingCascade
      || mineSeat?.pendingMadness,
    )
    const beginningTurn = rulesEnabled && turnState.step === 'untap' && activeSeat?.isMine
    const canPassPriority = rulesEnabled && prioritySeat?.isMine && !hasPendingLibraryOrSearch
    advanceCombatStepButton.disabled = isReadOnly
      || !socket.connected
      || turnState.gameOver === true
      || hasPendingLibraryOrSearch
      || !(resolvingDamage ? activeSeat?.isMine : beginningTurn || canPassPriority)
    advanceCombatStepButton.textContent = hasPendingLibraryOrSearch
      ? 'Finish choice first'
      : resolvingDamage
        ? `Resolve ${stepLabel.toLocaleLowerCase('en')}`
        : beginningTurn ? 'Begin turn'
          : canPassPriority ? 'Pass priority'
            : `Waiting for ${prioritySeat ? getSeatDisplayName(prioritySeat) : 'players'}`
    advanceCombatStepButton.title = canPassPriority && !resolvingDamage && !beginningTurn
      ? 'Pass priority once (Shortcut: Space)'
      : ''
    advanceCombatStepButton.setAttribute('aria-label', advanceCombatStepButton.textContent)
    if (undoLastActionButton) {
      const undoState = turnState.undoState
      const mySeat = store.ownedSeat()
      const canUndo = Boolean(undoState?.available)
        && mySeat !== undefined
        && undoState?.seatId === mySeat.id
        && turnState.gameOver !== true
      undoLastActionButton.hidden = !rulesEnabled || inOpeningHandPhase || inPregameChoices || !canUndo
      undoLastActionButton.disabled = isReadOnly || !socket.connected || !canUndo
      const undoLabel = undoState?.actionLabel ? `Undo: ${undoState.actionLabel}` : 'Undo last action'
      undoLastActionButton.title = undoLabel
      undoLastActionButton.setAttribute('aria-label', undoLabel)
    }
    const hasMultipleBlockers = (turnState.attackers ?? []).some((attack) =>
      (turnState.blockers ?? []).filter((block) => block.attackerId === attack.cardId).length > 1)
    orderCombatBlockersButton.hidden = !rulesEnabled
      || turnState.step !== 'declareBlockers'
      || !hasMultipleBlockers
      || !tableSeats.some((seat) => seat.id === turnState.activeSeatId && seat.isMine)
      || turnState.gameOver === true
    orderCombatBlockersButton.disabled = isReadOnly || !socket.connected
    endTurnButton.hidden = rulesEnabled
    endTurnButton.disabled = isReadOnly || !socket.connected || !activeSeat?.isMine
    endTurnButton.setAttribute('aria-label', activeSeat ? `End ${getSeatDisplayName(activeSeat)}'s turn` : 'End turn')

    for (const player of players) {
      const battlefield = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${player.id}"] .battlefield-zone`)!
      const isActive = player.id === turnState.activeSeatId
      battlefield.classList.toggle('is-active-turn', isActive)
      battlefield.setAttribute('aria-current', String(isActive))
      battlefield.setAttribute('aria-label', `${player.seat} battlefield${isActive ? ', current turn' : ''}`)
    }
  }

  startGameButton.addEventListener('click', () => {
    if (startGameButton.disabled || !socket.connected) return
    startGameButton.disabled = true
    socket.timeout(5000).emit('start-game', (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to start the game.')
      else showTableNotice('Game started! Opening hands of 7 dealt — Mulligan or click Keep / Lock In.', 'success')
      renderTurnIndicator()
    })
  })

  endTurnButton.addEventListener('click', () => {
    if (endTurnButton.disabled) return
    socket.timeout(5000).emit('end-turn', (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to end the turn.')
    })
  })

  undoLastActionButton?.addEventListener('click', () => {
    if (!undoLastActionButton || undoLastActionButton.disabled || !socket.connected) return
    undoLastActionButton.disabled = true
    socket.timeout(5000).emit('undo-last-action', (error: Error | null, response: ServerResponse & { actionLabel?: string }) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to undo.')
      else showTableNotice(response.actionLabel ? `Undid: ${response.actionLabel}.` : 'Last action undone.', 'success')
      renderTurnIndicator()
    })
  })

  toggleCombatRulesButton.addEventListener('click', () => {
    if (toggleCombatRulesButton.disabled) return
    socket.timeout(5000).emit('toggle-combat-rules', store.getTurnState().rulesEnabled !== true, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to change combat rules.')
      else showTableNotice(`Combat rules ${store.getTurnState().rulesEnabled ? 'enabled' : 'disabled'}.`, 'success')
    })
  })

  const togglePlanechaseBtn = document.querySelector<HTMLButtonElement>('#toggle-planechase')
  togglePlanechaseBtn?.addEventListener('click', () => {
    if (togglePlanechaseBtn.disabled || !socket.connected || store.isTableReadOnly()) return
    const turnState = store.getTurnState()
    const nextEnabled = turnState.planechaseEnabled !== true
    socket.timeout(5000).emit(
      'toggle-planechase',
      { enabled: nextEnabled, sharedDeck: turnState.planechaseSharedDeck !== false },
      (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to toggle Planechase.')
        else showTableNotice(`Planechase ${nextEnabled ? 'enabled' : 'disabled'}.`, 'success')
      },
    )
  })

  const togglePlanechaseDeckBtn = document.querySelector<HTMLButtonElement>('#toggle-planechase-deck-mode')
  togglePlanechaseDeckBtn?.addEventListener('click', () => {
    if (togglePlanechaseDeckBtn.disabled || !socket.connected || store.isTableReadOnly()) return
    const turnState = store.getTurnState()
    const nextShared = turnState.planechaseSharedDeck === false
    socket.timeout(5000).emit(
      'toggle-planechase',
      { enabled: turnState.planechaseEnabled === true, sharedDeck: nextShared },
      (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to update planar deck mode.')
        else showTableNotice(`Planar deck set to ${nextShared ? 'Shared' : 'Per-Player'}.`, 'success')
      },
    )
  })

  const rollPlanarDieBtn = document.querySelector<HTMLButtonElement>('#planechase-roll-die-btn')
  rollPlanarDieBtn?.addEventListener('click', () => {
    if (rollPlanarDieBtn.disabled || !socket.connected || store.isTableReadOnly()) return
    socket.timeout(5000).emit('roll-planar-die', (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to roll the planar die.')
      else {
        const faceLabel = response.face === 'planeswalk' ? 'Planeswalk!' : response.face === 'chaos' ? 'Chaos ensues!' : 'Blank face.'
        showTableNotice(`Planar die: ${faceLabel}`, 'success')
      }
    })
  })

  advanceCombatStepButton.addEventListener('click', () => {
    if (advanceCombatStepButton.disabled) return
    dismissTemporarilyHiddenDialogs(document)
    void (async () => {
      const turnState = store.getTurnState()
      const tableSeats = store.getSeats()
      const resolvingDamage = ['combatDamage', 'firstStrikeDamage'].includes(turnState.step ?? '') && !turnState.damageResolved
      const eventName = resolvingDamage
        ? 'resolve-combat-damage'
        : turnState.step === 'untap' ? 'advance-combat-step' : 'pass-priority'
      const keepTappedCardIds: string[] = []
      if (eventName === 'advance-combat-step') {
        const activeSeat = tableSeats.find((seat) =>
          seat.id === turnState.activeSeatId && seat.isMine)
        for (const cardId of turnState.optionalUntapCardIds ?? []) {
          const card = activeSeat?.battlefieldCards.find((permanent) => permanent.id === cardId)
          if (card && await promptDialog.confirm(
            card.name,
            `Choose not to untap ${card.name} during this untap step?`,
            { confirmLabel: 'Keep tapped', cancelLabel: 'Untap normally', eyebrow: 'DECISION', cardId: card.id, card },
          )) {
            keepTappedCardIds.push(cardId)
          }
        }
      }
      const handleResponse = (error: Error | null, response: ServerResponse) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to advance the turn.')
        else if (response.stackResolution) {
          const allTargetsIllegal = response.stackResolution.events.some((event) => event.type === 'all-targets-illegal')
          const triggerNote = response.stackResolution.queuedTriggerCount > 0
            ? ` ${response.stackResolution.queuedTriggerCount} triggered ${response.stackResolution.queuedTriggerCount === 1 ? 'ability was' : 'abilities were'} added to the stack.`
            : ''
          const resolutionMessage = allTargetsIllegal
            ? `${response.stackResolution.label} had no legal targets and had no effect.`
            : `${response.stackResolution.label} resolved.`
          showTableNotice(`${resolutionMessage}${triggerNote}`, 'success')
        } else if (response.warning) {
          showTableNotice(response.warning)
        } else if (response.queuedTriggerCount && response.queuedTriggerCount > 0) {
          showTableNotice(`${response.queuedTriggerCount} triggered ${response.queuedTriggerCount === 1 ? 'ability was' : 'abilities were'} added to the stack.`, 'success')
        } else if (response.combatResult) {
          const currentSeats = store.getSeats()
          const changes = response.combatResult.lifeChanges.map((change) => {
            const target = currentSeats.find((item) => item.id === change.seatId)
            const result = change.delta > 0 ? `gained ${change.delta}` : `lost ${Math.abs(change.delta)}`
            return `${target ? getSeatDisplayName(target) : 'A player'} ${result} life`
          })
          const deaths = response.combatResult.destroyedCards.map((card) => card.name)
          const summary = [...changes, ...deaths.map((name) => `${name} died`)]
          showTableNotice(summary.length > 0 ? summary.join('; ') : 'No combat damage was dealt.', 'success')
        }
      }
      if (eventName === 'advance-combat-step') {
        socket.timeout(5000).emit(eventName, { keepTappedCardIds }, handleResponse)
      } else {
        socket.timeout(5000).emit(eventName, handleResponse)
      }
    })()
  })

  phaseTrack.addEventListener('click', (event) => {
    if (store.isTableReadOnly()) return
    const pill = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-phase-id]')
    if (!pill || pill.disabled || !socket.connected) return
    const phaseId = pill.dataset.phaseId as PhaseOverviewId
    const mine = store.ownedSeat()
    if (!mine) return
    const turnState = store.getTurnState()
    const activeTarget = mine.priorityPassTarget
      && mine.priorityPassTarget.turnNumber === turnState.turnNumber
      && mine.priorityPassTarget.activeSeatId === turnState.activeSeatId
      ? mine.priorityPassTarget
      : null
    const isCurrentTarget = activeTarget !== null && (
      activeTarget.targetPhase === phaseId
      || (activeTarget.targetPhase === 'endOfTurn' && phaseId === 'end')
    )
    if (isCurrentTarget) {
      setPriorityPassTarget(null)
      return
    }
    const currentPhase = mapTurnStepToPhase(turnState.step).phaseId
    const isEndActive = currentPhase === 'end' && phaseId === 'end'
    if (turnState.activeSeatId === mine.id) setPriorityPassTarget(isEndActive ? 'endOfTurn' : phaseId)
    else openPhaseActionMenu(pill, phaseId, isEndActive)
  })

  phaseTrack.addEventListener('contextmenu', (event) => {
    if (store.isTableReadOnly()) return
    const pill = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-phase-id]')
    if (!pill || pill.disabled || !socket.connected) return
    event.preventDefault()
    const phaseId = pill.dataset.phaseId as PhaseOverviewId
    const currentPhase = mapTurnStepToPhase(store.getTurnState().step).phaseId
    openPhaseActionMenu(pill, phaseId, currentPhase === 'end' && phaseId === 'end')
  })

  phaseMenuUntilButton.addEventListener('click', () => {
    const target = phaseMenuUntilButton.dataset.targetPhase as PriorityPassTargetPhase | undefined
    if (target) setPriorityPassTarget(target)
  })
  phaseMenuEndTurnButton.addEventListener('click', () => setPriorityPassTarget('endOfTurn'))
  phaseMenuCancelSkipButton.addEventListener('click', () => setPriorityPassTarget(null))
  cancelPhaseSkipButton.addEventListener('click', () => setPriorityPassTarget(null))

  passTurnButton.addEventListener('click', () => {
    if (passTurnButton.disabled || !socket.connected) return
    const mine = store.ownedSeat()
    const turnState = store.getTurnState()
    const isAlreadyPassingTurn = mine?.priorityPassTarget?.targetPhase === 'endOfTurn'
      && mine.priorityPassTarget.turnNumber === turnState.turnNumber
      && mine.priorityPassTarget.activeSeatId === turnState.activeSeatId
    setPriorityPassTarget(isAlreadyPassingTurn ? null : 'endOfTurn')
  })

  toggleAutoPassButton.addEventListener('click', () => {
    if (toggleAutoPassButton.disabled || !socket.connected) return
    const mine = store.ownedSeat()
    if (!mine) return
    const nextEnabled = mine.autoPassEnabled !== true
    localStorage.setItem(AUTO_PASS_STORAGE_KEY, nextEnabled ? '1' : '0')
    socket.timeout(5000).emit('set-auto-pass', { enabled: nextEnabled }, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to toggle auto-pass.')
      else showTableNotice(
        nextEnabled
          ? 'Auto-pass enabled: priority will pass automatically when you have no legal plays.'
          : 'Auto-pass disabled: manual priority passing (hold priority / bluff mode).',
        'success',
      )
    })
  })

  const listenerAbort = new AbortController()

  document.addEventListener('pointerdown', (event) => {
    if (phaseActionMenu.hidden) return
    const target = event.target as Node | null
    if (target && (phaseActionMenu.contains(target) || phaseTrack.contains(target))) return
    closePhaseActionMenu()
  }, { signal: listenerAbort.signal })

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !phaseActionMenu.hidden) {
      closePhaseActionMenu()
      return
    }
    if (event.key === 'Escape' && judgeDrawer.isOpen() && !document.querySelector('dialog[open]')) {
      judgeDrawer.setOpen(false)
      return
    }
    if ((event.code === 'Space' || event.key === ' ')
      && !event.defaultPrevented
      && !event.repeat
      && !event.ctrlKey
      && !event.altKey
      && !event.metaKey
      && !event.shiftKey) {
      if (judgeDrawer.isOpen() || document.querySelector('#judge-drawer:not([hidden])')) return
      const isEditableOrJudgeNode = (node: EventTarget | null): boolean => {
        if (!(node instanceof Element)) return false
        if ((node as HTMLElement).isContentEditable) return true
        return Boolean(node.closest(
          'input, textarea, select, [contenteditable="true"], [contenteditable=""], #judge-drawer, .judge-drawer',
        ))
      }
      if (isEditableOrJudgeNode(event.target) || isEditableOrJudgeNode(document.activeElement)) return
      if (document.querySelector('dialog[open], dialog[data-temporarily-hidden="true"]')) return
      if (!phaseActionMenu.hidden) return
      const cardMenu = document.querySelector<HTMLElement>('#card-context-menu')
      const libMenu = document.querySelector<HTMLElement>('#library-card-context-menu')
      if ((cardMenu && !cardMenu.hidden) || (libMenu && !libMenu.hidden)) return

      const turnState = store.getTurnState()
      if (!turnState.rulesEnabled || turnState.gameOver === true || store.isTableReadOnly() || !socket.connected) return
      if (turnState.mulliganWindowOpen === true || turnState.pregameStatus?.active === true) return
      const resolvingDamage = ['combatDamage', 'firstStrikeDamage'].includes(turnState.step ?? '') && !turnState.damageResolved
      if (resolvingDamage || turnState.step === 'untap') return
      const prioritySeat = store.getSeats().find((seat) => seat.id === turnState.prioritySeatId)
      if (!prioritySeat?.isMine) return
      if (advanceCombatStepButton.hidden || advanceCombatStepButton.disabled) return

      event.preventDefault()
      advanceCombatStepButton.click()
    }
  }, { signal: listenerAbort.signal })

  return {
    renderTurnIndicator,
    closePhaseActionMenu,
    destroy(): void {
      listenerAbort.abort()
      paymentDialogs.destroy()
    },
  }
}
