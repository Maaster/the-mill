// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { TurnStep } from '../src/models.ts'
import {
  mapTurnStepToPhase,
  PHASE_OVERVIEW_ITEMS,
  renderPhaseTrackMarkup,
  updatePhaseTrack,
} from '../src/ui/phase-bar.ts'

describe('phase-bar (#355 Phase Overview)', () => {
  it('renders all 7 canonical phases in order', () => {
    expect(PHASE_OVERVIEW_ITEMS.map((item) => item.label)).toEqual([
      'Untap',
      'Upkeep',
      'Draw',
      'Main 1',
      'Combat',
      'Main 2',
      'End',
    ])
  })

  it('maps all 13 server TurnStep values into the 7 phases with sub-step badges', () => {
    const expected: Record<TurnStep, [string, string | null]> = {
      untap: ['untap', null],
      upkeep: ['upkeep', null],
      draw: ['draw', null],
      precombatMain: ['main1', null],
      beginningOfCombat: ['combat', 'Begin'],
      declareAttackers: ['combat', 'Attackers'],
      declareBlockers: ['combat', 'Blockers'],
      firstStrikeDamage: ['combat', '1st Strike'],
      combatDamage: ['combat', 'Damage'],
      endOfCombat: ['combat', 'End'],
      postcombatMain: ['main2', null],
      endStep: ['end', null],
      cleanup: ['end', 'Cleanup'],
    }

    for (const [step, [phaseId, subStepLabel]] of Object.entries(expected)) {
      const info = mapTurnStepToPhase(step as TurnStep)
      expect(info.phaseId).toBe(phaseId)
      expect(info.subStepLabel).toBe(subStepLabel)
    }
  })

  it('highlights active phase, marks earlier phases as passed, and shows combat sub-steps in DOM', () => {
    const container = document.createElement('div')
    container.innerHTML = renderPhaseTrackMarkup()

    updatePhaseTrack(container, {
      turnNumber: 3,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'declareAttackers',
    })

    const combatPill = container.querySelector<HTMLElement>('[data-phase-id="combat"]')!
    expect(combatPill.classList.contains('is-active')).toBe(true)
    expect(combatPill.getAttribute('aria-current')).toBe('step')

    const subBadge = combatPill.querySelector<HTMLElement>('[data-phase-substep="combat"]')!
    expect(subBadge.hidden).toBe(false)
    expect(subBadge.textContent).toBe('Attackers')

    const main1Pill = container.querySelector<HTMLElement>('[data-phase-id="main1"]')!
    expect(main1Pill.classList.contains('is-passed')).toBe(true)
    expect(main1Pill.classList.contains('is-active')).toBe(false)

    const endPill = container.querySelector<HTMLElement>('[data-phase-id="end"]')!
    expect(endPill.classList.contains('is-passed')).toBe(false)
    expect(endPill.classList.contains('is-active')).toBe(false)

    // Disabling rules clears active phase indicator.
    updatePhaseTrack(container, {
      turnNumber: 3,
      activeSeatId: 1,
      rulesEnabled: false,
      step: 'declareAttackers',
    })
    expect(combatPill.classList.contains('is-active')).toBe(false)
    expect(combatPill.getAttribute('aria-current')).toBeNull()
    expect(subBadge.hidden).toBe(true)
  })

  it('makes future phases clickable and highlights active phase-skip targets (#362, #363)', () => {
    const container = document.createElement('div')
    container.innerHTML = renderPhaseTrackMarkup()

    updatePhaseTrack(
      container,
      {
        turnNumber: 3,
        activeSeatId: 1,
        rulesEnabled: true,
        step: 'precombatMain',
      },
      {
        canInteract: true,
        isMyTurn: true,
        passTarget: { targetPhase: 'combat', turnNumber: 3, activeSeatId: 1 },
      },
    )

    const upkeepBtn = container.querySelector<HTMLButtonElement>('[data-phase-id="upkeep"]')!
    const main1Btn = container.querySelector<HTMLButtonElement>('[data-phase-id="main1"]')!
    const combatBtn = container.querySelector<HTMLButtonElement>('[data-phase-id="combat"]')!
    const endBtn = container.querySelector<HTMLButtonElement>('[data-phase-id="end"]')!

    expect(upkeepBtn.disabled).toBe(true)
    expect(main1Btn.disabled).toBe(true)
    expect(combatBtn.disabled).toBe(false)
    expect(combatBtn.classList.contains('is-skip-target')).toBe(true)
    expect(combatBtn.getAttribute('aria-pressed')).toBe('true')
    expect(combatBtn.querySelector<HTMLElement>('[data-phase-skip-dot="combat"]')!.hidden).toBe(false)

    expect(endBtn.disabled).toBe(false)
    expect(endBtn.classList.contains('is-clickable')).toBe(true)
    expect(endBtn.title).toContain('fast-forward to End')

    // On opponent's turn, tooltips advertise pass-until menu
    updatePhaseTrack(
      container,
      {
        turnNumber: 3,
        activeSeatId: 2,
        rulesEnabled: true,
        step: 'precombatMain',
      },
      {
        canInteract: true,
        isMyTurn: false,
        passTarget: null,
      },
    )
    expect(endBtn.title).toContain('pass priority until End')
    expect(combatBtn.classList.contains('is-skip-target')).toBe(false)
  })
})
