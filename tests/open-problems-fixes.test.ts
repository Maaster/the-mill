// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { advanceTurn } from '../server/table/seat-session.mjs'
import { createReplayRecorder } from '../server/table/replay-store.mjs'
import { createHttpRequestHandler } from '../server/app/http-routes.mjs'
import { newTargetCandidates } from '../server/engine/new-targets.mjs'
import { startNextTriggeredTargetChoice } from '../server/rules-triggers/choices.mjs'
import { createEffectDecisionControls } from '../src/features/decision-renderers.ts'
import { createCombatDialogsController } from '../src/features/combat-dialogs.ts'
import { renderCatalogAndDeckDialogsTemplate } from '../src/ui/shell-drawers-template.ts'
import { renderGameplayDialogsTemplate } from '../src/ui/shell-dialogs-template.ts'
import { sanitizeCardImageUrl } from '../src/domain/card-lookup.ts'

describe('openProblems.md fixes', () => {
  it('1. Import Deck textarea starts empty without a pre-inputted decklist', () => {
    const html = renderCatalogAndDeckDialogsTemplate()
    document.body.innerHTML = html
    const textarea = document.querySelector<HTMLTextAreaElement>('#decklist-input')
    expect(textarea).not.toBeNull()
    expect(textarea!.value).toBe('')
    expect(textarea!.placeholder.length).toBeGreaterThan(0)
  })

  it('2. Relative card-image URLs stay valid for Ctrl preview while resolved http://localhost URLs fall back', () => {
    const relUrl = '/api/card-images/front/d/9/d9934129-11b4-4e91-b81c-9d8e5bb14523.webp?v=1'
    expect(sanitizeCardImageUrl(relUrl)).toBe(relUrl)
    expect(sanitizeCardImageUrl(`http://localhost:3000${relUrl}`)).toBe('/card-back.webp')
  })

  it('3. Target selection labels use player names instead of Seat N', () => {
    const seats = [
      { id: 1, playerName: 'Chris', resumeToken: 't1', isEliminated: false, battlefieldCards: [], graveyardCards: [], exileCards: [] },
      { id: 2, playerName: 'AI (Mono-Green Baseline)', resumeToken: 't2', isEliminated: false, battlefieldCards: [], graveyardCards: [], exileCards: [] },
    ]
    const candidates = newTargetCandidates(
      seats,
      { stack: [] },
      { id: 'spell-1', controllerSeatId: 1, targets: [{ seatId: 'targetSeat', requirePlayer: true }] },
      0,
    )
    expect(candidates.map((c) => c.label)).toEqual(['Chris', 'AI (Mono-Green Baseline)'])

    const turnState: {
      stack: Record<string, unknown>[]
      pendingProcedure?: unknown
      activeSeatId: number
      prioritySeatId: number
      step: string
      turnNumber: number
      rulesEnabled: boolean
    } = {
      stack: [{
        id: 'trig-1',
        kind: 'triggeredAbility',
        label: 'Iceberg Cancrix trigger',
        controllerSeatId: 1,
        targetKind: 'player',
        targetSeats: [1, 2],
        instructions: [{ type: 'effectProgram', targets: [{ seatId: 'targetSeat', requirePlayer: true }], program: [] }],
      }],
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      turnNumber: 4,
      rulesEnabled: true,
    }
    const waiting = startNextTriggeredTargetChoice(seats, turnState, [])
    expect(waiting).toBe(true)
    const pending = (turnState as { pendingKeywordChoice?: { decision?: { options?: { label: string }[] } } }).pendingKeywordChoice
    expect(pending?.decision?.options?.map((o) => o.label)).toEqual(['Chris', 'AI (Mono-Green Baseline)'])
  })

  it('4. Blocker choice opens a visual gallery of attackers with Ctrl preview attached', () => {
    document.body.innerHTML = renderGameplayDialogsTemplate()
    const orderBtn = document.createElement('button')
    orderBtn.id = 'order-combat-blockers'
    document.body.append(orderBtn)

    const dialog = document.querySelector<HTMLDialogElement>('#combat-choice-dialog')!
    dialog.showModal = () => { dialog.open = true }
    dialog.close = () => { dialog.open = false }

    const attached: { name: string; imageUrl: string }[] = []
    const cardPreview = {
      attach: (_el: HTMLElement, imageUrl: string, name: string) => {
        attached.push({ name, imageUrl })
      },
      clearWithin: vi.fn(),
      getHoveredCard: () => null,
      setHoveredCard: vi.fn(),
      setHost: vi.fn(),
      destroy: vi.fn(),
      refresh: vi.fn(),
    }

    const attacker = {
      id: 'atk-1',
      name: 'Mossborn Hydra',
      type_line: 'Creature — Elemental Hydra',
      imageUrl: '/api/card-images/front/a/b/abc.webp',
      power: '8',
      toughness: '8',
      keywords: ['Trample'],
      x: 50,
      y: 50,
      rotation: 0,
    }
    const seats = [
      { id: 1, playerName: 'Chris', occupied: true, isMine: true, isEliminated: false, battlefieldCards: [] },
      { id: 2, playerName: 'AI', occupied: true, isMine: false, isEliminated: false, battlefieldCards: [attacker] },
    ]
    const turnState = {
      turnNumber: 6,
      activeSeatId: 2,
      rulesEnabled: true,
      step: 'declareBlockers',
      attackers: [{ cardId: 'atk-1', defenderSeatId: 1 }],
      blockers: [],
    }

    const controller = createCombatDialogsController({
      doc: document,
      socket: { connected: true, timeout: () => ({ emit: vi.fn() }) } as never,
      getSeats: () => seats as never,
      getTurnState: () => turnState as never,
      ownedSeat: () => seats[0] as never,
      getSeatDisplayName: (seat) => seat.playerName ?? `Player ${seat.id}`,
      showTableNotice: vi.fn(),
      cardPreview: cardPreview as never,
    })

    controller.openCombatChoice('blocker', 'blk-1')
    const gallery = document.querySelector<HTMLDivElement>('#combat-attacker-gallery')!
    const select = document.querySelector<HTMLSelectElement>('#combat-choice-select')!
    expect(gallery.hidden).toBe(false)
    expect(select.hidden).toBe(true)
    const cards = gallery.querySelectorAll('.combat-attacker-card')
    expect(cards).toHaveLength(1)
    expect(cards[0].textContent).toContain('Mossborn Hydra')
    expect(cards[0].textContent).toContain('8/8')
    expect(cards[0].textContent).toContain('Trample')
    expect(attached).toEqual([{ name: 'Mossborn Hydra', imageUrl: '/api/card-images/front/a/b/abc.webp' }])
  })

  it('5. Creature type decision renders a searchable picker with live filtering', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ready: true, creatureTypes: ['Elf', 'Golem', 'Human', 'Wizard'] }),
    } as Response)

    try {
      const onChoose = vi.fn()
      const controls = createEffectDecisionControls(
        {
          type: 'chooseName',
          chooserSeatId: 1,
          prompt: 'Choose a creature type for Roaming Throne.',
          nameKind: 'creatureType',
          excludeLandNames: false,
          suggestions: ['Golem'],
        },
        onChoose,
        false,
      )
      document.body.replaceChildren(...controls)
      await new Promise((resolve) => setTimeout(resolve, 0))

      const input = document.querySelector<HTMLInputElement>('.creature-type-picker-input')!
      const buttons = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.creature-type-picker-list button'))
      expect(buttons().map((b) => b.textContent)).toEqual(['Golem', 'Elf', 'Human', 'Wizard'])

      input.value = 'wiz'
      input.dispatchEvent(new Event('input'))
      expect(buttons().map((b) => b.textContent)).toEqual(['Wizard'])

      buttons()[0].click()
      expect(onChoose).toHaveBeenCalledWith({ value: 'Wizard' })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('6. advanceTurn preserves gameStarted=true so replay records every turn', () => {
    const seats = [
      { id: 1, playerName: 'Chris', resumeToken: 't1', isEliminated: false, battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, playerName: 'AI', resumeToken: 't2', isEliminated: false, battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const recorder = createReplayRecorder({ tableId: 'test' })
    let turnState = { turnNumber: 1, activeSeatId: 1, gameStarted: true, rulesEnabled: false, gameOver: false }
    recorder.recordFrame({ seats, turnState })
    for (let turn = 2; turn <= 5; turn += 1) {
      turnState = { ...turnState, ...advanceTurn(seats, turnState) }
      expect(turnState.gameStarted).toBe(true)
      recorder.recordFrame({ seats, turnState })
    }
    expect(recorder.frameCount).toBe(5)
  })

  it('7. GET /api/cards/creature-types returns empty when catalog is not ready and full list when ready', async () => {
    const invoke = async (cardCatalog: { getStatus: () => { ready: boolean; cardCount: number }; getCreatureTypes: () => string[] }) => {
      const handler = createHttpRequestHandler({
        cardCatalog,
        withLocalImages: (v: unknown) => v,
        backendVersion: '1.1.0',
      })
      let status = 0
      let body = ''
      const res = {
        headersSent: false,
        writableEnded: false,
        writeHead(code: number) { status = code; this.headersSent = true; return this },
        end(chunk = '') { body += String(chunk); this.writableEnded = true },
      }
      await handler({ method: 'GET', url: '/api/cards/creature-types', headers: { host: 'localhost:3001' } }, res)
      return { status, json: JSON.parse(body) }
    }

    const notReady = await invoke({
      getStatus: () => ({ ready: false, cardCount: 0 }),
      getCreatureTypes: () => ['ShouldNotAppear'],
    })
    expect(notReady.status).toBe(200)
    expect(notReady.json).toEqual({ ready: false, creatureTypes: [] })

    const ready = await invoke({
      getStatus: () => ({ ready: true, cardCount: 30000 }),
      getCreatureTypes: () => ['Elf', 'Golem', 'Human'],
    })
    expect(ready.status).toBe(200)
    expect(ready.json).toEqual({ ready: true, creatureTypes: ['Elf', 'Golem', 'Human'] })
  })
})
