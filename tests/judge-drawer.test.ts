// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mountApp } from '../src/app-shell.ts'
import { createJudgeDrawer, type JudgeEntry } from '../src/ui/judge-drawer.ts'

describe('Phase 3 — Judge Chat Drawer UI (Private & Public modes, CR citations, XSS safety)', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>'
    mountApp()
  })

  function setupDrawer(overrides: Partial<Parameters<typeof createJudgeDrawer>[0]> = {}) {
    const askJudge = vi.fn(async (payload) => ({
      ok: true,
      scope: payload.scope,
      entry: {
        id: `msg-${Math.random().toString(36).slice(2)}`,
        scope: payload.scope,
        seatId: 1,
        askedByName: 'Alice',
        question: payload.question,
        focusCardId: payload.focusCardId,
        focusCardName: payload.focusCardId ? 'Mosswort Bridge' : null,
        answer: 'Your creatures have total power **7** (needs 10) under CR 702.75a. <img src=x onerror=alert(1)>',
        citations: [{ id: '702.75a', text: '702.75a Hideaway is a triggered ability.' }],
        toolsUsed: ['get_board_summary', 'probe_action', 'lookup_cr'],
        mode: 'llm' as const,
        timestamp: new Date().toISOString(),
      },
    }))
    const clearJudge = vi.fn(async () => ({ ok: true }))
    const fetchCrRule = vi.fn(async (id: string) => ({ id, text: `${id} Fetched CR rule text.` }))
    const onOpenChange = vi.fn()

    const drawer = createJudgeDrawer({
      drawer: document.querySelector<HTMLElement>('#judge-drawer')!,
      tabButton: document.querySelector<HTMLButtonElement>('#open-judge-drawer')!,
      closeButton: document.querySelector<HTMLButtonElement>('#judge-drawer-close')!,
      askJudge,
      clearJudge,
      fetchCrRule,
      onOpenChange,
      hasClaimedSeat: () => true,
      ...overrides,
    })

    return { drawer, askJudge, clearJudge, fetchCrRule, onOpenChange }
  }

  it('opens in Private mode by default, renders answers XSS-safely, and expands clickable CR popovers', async () => {
    const { drawer, askJudge } = setupDrawer()
    drawer.setStatus({ configured: true, mode: 'llm', model: 'gemini-2.5-flash' })
    expect(document.querySelector('#judge-mode-pill')?.textContent).toContain('gemini-2.5-flash')

    drawer.setOpen(true)
    expect(drawer.isOpen()).toBe(true)
    expect(drawer.getScope()).toBe('private')

    const input = document.querySelector<HTMLTextAreaElement>('#judge-input')!
    input.value = 'Why can I not use hideaway?'
    document.querySelector<HTMLFormElement>('#judge-form')!.dispatchEvent(new Event('submit', { cancelable: true }))

    await vi.waitFor(() => {
      expect(askJudge).toHaveBeenCalledWith({ question: 'Why can I not use hideaway?', scope: 'private' })
      expect(document.querySelectorAll('[data-testid="judge-exchange-private"]')).toHaveLength(1)
    })

    // XSS safety: raw HTML tag must be rendered as text, never an <img> element
    expect(document.querySelector('#judge-messages img')).toBeNull()
    expect(document.querySelector('#judge-messages')?.textContent).toContain('<img src=x onerror=alert(1)>')

    // Clickable CR 702.75a badge expands verbatim CR text
    const crBadge = document.querySelector<HTMLButtonElement>('[data-testid="judge-cr-702.75a"]')!
    expect(crBadge).not.toBeNull()
    crBadge.click()

    const popover = document.querySelector<HTMLElement>('[data-testid="judge-cr-popover"]')!
    expect(popover.hidden).toBe(false)
    expect(popover.textContent).toContain('702.75a Hideaway is a triggered ability.')

    // Clicking again collapses it
    crBadge.click()
    expect(popover.hidden).toBe(true)
  })

  it('locks Public mode when a hidden hand card is attached and unlocks once cleared', () => {
    const { drawer } = setupDrawer()
    drawer.setScope('public')
    expect(drawer.getScope()).toBe('public')

    drawer.openWithFocus({ cardId: 'hand-1', name: "Sheoldred's Edict", isHiddenZone: true })
    expect(drawer.isOpen()).toBe(true)
    expect(drawer.getScope()).toBe('private')
    expect(document.querySelector<HTMLButtonElement>('#judge-scope-public')!.disabled).toBe(true)
    expect(document.querySelector('#judge-focus-name')?.textContent).toContain("Sheoldred's Edict")

    // Attempting to switch to Public while hidden card is attached stays in Private
    drawer.setScope('public')
    expect(drawer.getScope()).toBe('private')

    // Clearing the attached card re-enables Public mode
    document.querySelector<HTMLButtonElement>('#judge-focus-clear')!.click()
    expect(document.querySelector<HTMLButtonElement>('#judge-scope-public')!.disabled).toBe(false)
    drawer.setScope('public')
    expect(drawer.getScope()).toBe('public')
  })

  it('shows unread badges for incoming Public Judge rulings and clears them when viewed', () => {
    const { drawer } = setupDrawer()
    const publicMsg: JudgeEntry = {
      id: 'pub-1',
      scope: 'public',
      seatId: 2,
      askedByName: 'Bob',
      question: 'Does Shroud stop sacrifice?',
      answer: 'No — sacrifice effects that do not target bypass Shroud (CR 702.18a).',
      citations: [{ id: '702.18a', text: '702.18a Shroud is a static ability.' }],
      toolsUsed: ['lookup_cr'],
      mode: 'llm',
      timestamp: new Date().toISOString(),
    }

    // Drawer is closed -> unread badges appear on both side-edge tab and Public sub-tab
    drawer.addPublicEntry(publicMsg)
    expect(document.querySelector<HTMLElement>('#judge-tab-unread')!.hidden).toBe(false)
    expect(document.querySelector<HTMLElement>('#judge-tab-unread')!.textContent).toBe('1')
    expect(document.querySelector<HTMLElement>('#judge-public-unread')!.hidden).toBe(false)

    // Opening drawer on Private still keeps Public unread badge until user switches to Public
    drawer.setOpen(true)
    expect(document.querySelector<HTMLElement>('#judge-public-unread')!.hidden).toBe(false)

    // Switching to Public clears unread badges and renders the ruling with Bob's name
    drawer.setScope('public')
    expect(document.querySelector<HTMLElement>('#judge-tab-unread')!.hidden).toBe(true)
    expect(document.querySelector<HTMLElement>('#judge-public-unread')!.hidden).toBe(true)
    expect(document.querySelector('#judge-messages')?.textContent).toContain('Bob · Public')
  })
})
