import type { PriorityPassTarget, PriorityPassTargetPhase, TurnState, TurnStep } from '../models.ts'

export type PhaseOverviewId = 'untap' | 'upkeep' | 'draw' | 'main1' | 'combat' | 'main2' | 'end'

type PhaseOverviewItem = {
  id: PhaseOverviewId
  label: string
  shortLabel: string
}

export const PHASE_OVERVIEW_ITEMS: readonly PhaseOverviewItem[] = [
  { id: 'untap', label: 'Untap', shortLabel: 'Untap' },
  { id: 'upkeep', label: 'Upkeep', shortLabel: 'Upkeep' },
  { id: 'draw', label: 'Draw', shortLabel: 'Draw' },
  { id: 'main1', label: 'Main 1', shortLabel: 'Main 1' },
  { id: 'combat', label: 'Combat', shortLabel: 'Combat' },
  { id: 'main2', label: 'Main 2', shortLabel: 'Main 2' },
  { id: 'end', label: 'End', shortLabel: 'End' },
] as const

export function getPhaseLabel(phase: PriorityPassTargetPhase): string {
  if (phase === 'endOfTurn') return 'End of turn'
  return PHASE_OVERVIEW_ITEMS.find((item) => item.id === phase)?.label ?? phase
}

type ActivePhaseInfo = {
  phaseId: PhaseOverviewId | null
  subStepLabel: string | null
  stepLabel: string
}

type PhaseTrackOptions = {
  canInteract?: boolean
  isMyTurn?: boolean
  passTarget?: PriorityPassTarget | null
}

export function mapTurnStepToPhase(step: TurnStep | null | undefined): ActivePhaseInfo {
  switch (step) {
    case 'untap':
      return { phaseId: 'untap', subStepLabel: null, stepLabel: 'Untap' }
    case 'upkeep':
      return { phaseId: 'upkeep', subStepLabel: null, stepLabel: 'Upkeep' }
    case 'draw':
      return { phaseId: 'draw', subStepLabel: null, stepLabel: 'Draw' }
    case 'precombatMain':
      return { phaseId: 'main1', subStepLabel: null, stepLabel: 'Main 1' }
    case 'beginningOfCombat':
      return { phaseId: 'combat', subStepLabel: 'Begin', stepLabel: 'Beginning of Combat' }
    case 'declareAttackers':
      return { phaseId: 'combat', subStepLabel: 'Attackers', stepLabel: 'Declare Attackers' }
    case 'declareBlockers':
      return { phaseId: 'combat', subStepLabel: 'Blockers', stepLabel: 'Declare Blockers' }
    case 'firstStrikeDamage':
      return { phaseId: 'combat', subStepLabel: '1st Strike', stepLabel: 'First Strike Damage' }
    case 'combatDamage':
      return { phaseId: 'combat', subStepLabel: 'Damage', stepLabel: 'Combat Damage' }
    case 'endOfCombat':
      return { phaseId: 'combat', subStepLabel: 'End', stepLabel: 'End of Combat' }
    case 'postcombatMain':
      return { phaseId: 'main2', subStepLabel: null, stepLabel: 'Main 2' }
    case 'endStep':
      return { phaseId: 'end', subStepLabel: null, stepLabel: 'End Step' }
    case 'cleanup':
      return { phaseId: 'end', subStepLabel: 'Cleanup', stepLabel: 'Cleanup' }
    default:
      return { phaseId: null, subStepLabel: null, stepLabel: '' }
  }
}

export function renderPhaseTrackMarkup(): string {
  return PHASE_OVERVIEW_ITEMS.map((item, index) => {
    const arrow = index > 0 ? '<span class="phase-arrow" aria-hidden="true">→</span>' : ''
    return `${arrow}<button type="button" class="phase-step-pill" data-phase-id="${item.id}" data-testid="phase-step-${item.id}" disabled>
      <span class="phase-step-label">${item.label}</span>
      <span class="phase-substep-badge" data-phase-substep="${item.id}" hidden></span>
      <span class="phase-skip-dot" data-phase-skip-dot="${item.id}" aria-hidden="true" hidden>⏭</span>
    </button>`
  }).join('')
}

export function updatePhaseTrack(
  container: HTMLElement,
  turnState: TurnState,
  options: PhaseTrackOptions = {},
): ActivePhaseInfo {
  const rulesEnabled = turnState.rulesEnabled === true
  const info = rulesEnabled ? mapTurnStepToPhase(turnState.step) : { phaseId: null, subStepLabel: null, stepLabel: '' }
  const canInteract = Boolean(options.canInteract)
    && rulesEnabled
    && !turnState.gameOver
    && turnState.mulliganWindowOpen !== true
    && turnState.pregameStatus?.active !== true
    && info.phaseId !== null
  const isMyTurn = options.isMyTurn === true
  const passTarget = options.passTarget && options.passTarget.turnNumber === turnState.turnNumber
    && options.passTarget.activeSeatId === turnState.activeSeatId
    ? options.passTarget
    : null

  container.classList.toggle('is-rules-active', rulesEnabled)
  container.classList.toggle('is-interactive', canInteract)
  container.dataset.activePhase = info.phaseId ?? ''
  container.dataset.skipTarget = passTarget?.targetPhase ?? ''

  const activeIndex = info.phaseId
    ? PHASE_OVERVIEW_ITEMS.findIndex((item) => item.id === info.phaseId)
    : -1

  container.querySelectorAll<HTMLButtonElement>('[data-phase-id]').forEach((pill, index) => {
    const phaseId = pill.dataset.phaseId as PhaseOverviewId
    const isActive = phaseId === info.phaseId
    const isPassed = activeIndex >= 0 && index < activeIndex
    const isUpcoming = activeIndex >= 0 && index > activeIndex
    const isSkipTarget = passTarget !== null && (
      passTarget.targetPhase === phaseId
      || (passTarget.targetPhase === 'endOfTurn' && phaseId === 'end')
    )
    const isClickable = canInteract && (isUpcoming || (isActive && phaseId === 'end') || isSkipTarget)

    pill.classList.toggle('is-active', isActive)
    pill.classList.toggle('is-passed', isPassed)
    pill.classList.toggle('is-clickable', isClickable)
    pill.classList.toggle('is-skip-target', isSkipTarget)
    pill.disabled = !isClickable

    if (isActive) {
      pill.setAttribute('aria-current', 'step')
    } else {
      pill.removeAttribute('aria-current')
    }
    pill.setAttribute('aria-pressed', String(isSkipTarget))

    const phaseLabel = getPhaseLabel(phaseId)
    if (isSkipTarget) {
      const targetText = passTarget.targetPhase === 'endOfTurn' ? 'end of turn' : phaseLabel
      pill.title = `Passing priority until ${targetText}. Click to cancel.`
    } else if (isClickable) {
      if (isMyTurn) {
        pill.title = isActive && phaseId === 'end'
          ? 'Click to pass priority through the end of your turn'
          : `Click to fast-forward to ${phaseLabel}`
      } else {
        pill.title = `Click for options to pass priority until ${phaseLabel}`
      }
    } else {
      pill.title = isActive ? `Current phase: ${info.stepLabel || phaseLabel}` : phaseLabel
    }

    const subBadge = pill.querySelector<HTMLElement>(`[data-phase-substep="${phaseId}"]`)
    if (subBadge) {
      const showSub = isActive && Boolean(info.subStepLabel)
      subBadge.hidden = !showSub
      subBadge.textContent = showSub ? info.subStepLabel! : ''
    }
    const skipDot = pill.querySelector<HTMLElement>(`[data-phase-skip-dot="${phaseId}"]`)
    if (skipDot) {
      skipDot.hidden = !isSkipTarget
    }
  })

  return info
}
