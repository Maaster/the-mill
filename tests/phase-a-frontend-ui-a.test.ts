// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Socket } from 'socket.io-client'
import { mountApp } from '../src/app-shell.ts'
import { createAbilityActivationController } from '../src/features/ability-activation-controller.ts'
import { createLandController } from '../src/features/land-controller.ts'
import { initializeLibraryActions } from '../src/features/library-actions.ts'
import type { BattlefieldCard, HandCard, SeatSnapshot, TurnState } from '../src/models.ts'
import { createCardPreview } from '../src/ui/card-preview.ts'

vi.mock('../src/services/socket.ts', () => {
  const emit = vi.fn()
  const timeout = vi.fn(() => ({ emit }))
  return {
    socket: {
      connected: true,
      emit,
      timeout,
    },
  }
})

function ensureDialogPolyfill(): void {
  if (typeof HTMLDialogElement === 'undefined') return
  if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '')
    }
  }
  if (typeof HTMLDialogElement.prototype.close !== 'function') {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
  }
}

function makeTurnState(overrides: Partial<TurnState> = {}): TurnState {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    phase: 'precombatMain',
    prioritySeatId: 1,
    stack: [],
    continuousEffects: [],
    attackers: [],
    blockers: [],
    ...overrides,
  } as TurnState
}

function makeSeat(id: number, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    playerName: `Player ${id}`,
    occupied: true,
    isMine: id === 1,
    isEliminated: false,
    lifeTotal: 20,
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    sideboardCards: [],
    libraryCount: 40,
    manaCounters: {},
    pendingInspection: null,
    pendingDiscover: null,
    pendingCascade: null,
    pendingMadness: null,
    pendingLandcycling: null,
    pendingRulesChoice: null,
    ...overrides,
  } as unknown as SeatSnapshot
}

function makeBattlefieldCard(
  id: string,
  name: string,
  typeLine: string,
  overrides: Partial<BattlefieldCard> = {},
): BattlefieldCard {
  return {
    id,
    name,
    type_line: typeLine,
    imageUrl: '',
    x: 0,
    y: 0,
    rotation: 0,
    isFlipped: false,
    keywords: [],
    ...overrides,
  } as BattlefieldCard
}

function makeHandCard(
  id: string,
  name: string,
  typeLine: string,
  overrides: Partial<HandCard> = {},
): HandCard {
  return {
    id,
    name,
    type_line: typeLine,
    imageUrl: '',
    ...overrides,
  } as HandCard
}

describe('Phase A Frontend UI fixes (Section 3, items 1-4)', () => {
  beforeEach(() => {
    ensureDialogPolyfill()
    document.body.innerHTML = '<div id="app"></div>'
    mountApp()
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  describe('1. Choice modal title formatting (library-actions.ts)', () => {
    it('renders clean card/source titles instead of raw engine kind strings', () => {
      let currentSeat = makeSeat(1, {
        pendingRulesChoice: {
          kind: 'effect-decision',
          chooserSeatId: 1,
          sourceCardName: 'Swords to Plowshares',
          instructionIndex: 0,
          decision: {
            type: 'chooseOne',
            prompt: 'Choose an option.',
            options: [{ value: 'a', label: 'Option A' }],
          },
        } as unknown as SeatSnapshot['pendingRulesChoice'],
      })

      const actions = initializeLibraryActions(
        () => currentSeat,
        () => {},
        () => makeTurnState(),
      )

      actions.updateControls()
      const title = document.querySelector<HTMLHeadingElement>('#keyword-choice-title')!
      expect(title.textContent).toBe('Swords to Plowshares')
      expect(title.textContent).not.toContain('effect-decision')

      currentSeat = makeSeat(1, {
        pendingRulesChoice: {
          kind: 'effect-decision',
          chooserSeatId: 1,
          sourceCardName: '',
          instructionIndex: 0,
          decision: {
            type: 'chooseOne',
            prompt: 'Pick one.',
            options: [{ value: 'a', label: 'A' }],
          },
        } as unknown as SeatSnapshot['pendingRulesChoice'],
      })
      actions.updateControls()
      expect(title.textContent).toBe('Choose an option')
    })
  })

  describe('2. Dynamic label and button text on #land-entry-choice-dialog', () => {
    function setupLandController(seats: SeatSnapshot[], turnState: TurnState = makeTurnState()) {
      const mockSocket = {
        connected: true,
        timeout: vi.fn(() => ({ emit: vi.fn() })),
      } as unknown as Socket
      return createLandController({
        doc: document,
        socket: mockSocket,
        promptDialog: {
          confirm: vi.fn(async () => false),
          chooseOne: vi.fn(async () => null),
          promptText: vi.fn(async () => null),
        } as never,
        getSeats: () => seats,
        getTurnState: () => turnState,
        ownedSeat: () => seats.find((seat) => seat.isMine),
        showTableNotice: vi.fn(),
        onCastSpellFace: vi.fn(),
      })
    }

    it('updates label, submit, and decline button text for each land entry mode and resets on reopen', () => {
      const revealLand = makeHandCard('reveal-land', 'Choked Estuary', 'Land', {
        landEntryChoice: { kind: 'revealOrTapped', subtypes: ['Island', 'Swamp'] },
      })
      const islandInHand = makeHandCard('hand-island', 'Island', 'Basic Land — Island')
      const lotusVale = makeHandCard('lotus-vale', 'Lotus Vale', 'Land', {
        landEntryChoice: { kind: 'sacrificeTwoLands' },
      })
      const lakeOfTheDead = makeHandCard('lake', 'Lake of the Dead', 'Land', {
        landEntryChoice: { kind: 'sacrificeSwamp' },
      })
      const echoingDeeps = makeHandCard('echoing', 'Echoing Deeps', 'Land — Cave', {
        landEntryChoice: { kind: 'copyLandFromGraveyard' },
      })
      const vesuva = makeHandCard('vesuva', 'Vesuva', 'Land', {
        landEntryChoice: { kind: 'copyLandFromBattlefield' },
      })
      const gemstone = makeHandCard('gemstone', 'Gemstone Caverns', 'Legendary Land', {
        landEntryChoice: { kind: 'gemstoneCavernsOpeningHand' },
      })

      const seat1 = makeSeat(1, {
        handCards: [revealLand, islandInHand, lotusVale, lakeOfTheDead, echoingDeeps, vesuva, gemstone],
        battlefieldCards: [
          makeBattlefieldCard('bf-swamp-1', 'Swamp', 'Basic Land — Swamp'),
          makeBattlefieldCard('bf-swamp-2', 'Swamp', 'Basic Land — Swamp'),
        ],
        graveyardCards: [
          makeHandCard('gy-forest', 'Forest', 'Basic Land — Forest'),
        ],
      })
      const turnState = makeTurnState({
        turnNumber: 1,
        activeSeatId: 2,
        gemstoneCavernsOpeningWindowOpen: true,
      })

      const controller = setupLandController([seat1, makeSeat(2, { isMine: false })], turnState)
      const dialog = document.querySelector<HTMLDialogElement>('#land-entry-choice-dialog')!
      const label = document.querySelector<HTMLLabelElement>('#land-entry-choice-label')!
      const select = document.querySelector<HTMLSelectElement>('#land-entry-choice-select')!
      const decline = document.querySelector<HTMLButtonElement>('#land-entry-choice-decline')!
      const submit = document.querySelector<HTMLButtonElement>('#land-entry-choice-submit')!

      // Mode 1: sacrificeTwoLands
      controller.playLand('lotus-vale')
      expect(dialog.open).toBe(true)
      expect(select.multiple).toBe(true)
      expect(label.textContent).toBe('Choose two untapped lands to sacrifice')
      expect(submit.textContent).toBe('Sacrifice two lands')
      expect(decline.hidden).toBe(false)
      expect(decline.textContent).toBe('Decline (put into graveyard)')
      dialog.close()

      // Mode 2: sacrificeSwamp
      controller.playLand('lake')
      expect(select.multiple).toBe(false)
      expect(label.textContent).toBe('Choose a Swamp to sacrifice')
      expect(submit.textContent).toBe('Sacrifice Swamp')
      expect(decline.textContent).toBe('Decline (put into graveyard)')
      dialog.close()

      // Mode 3: copyLandFromGraveyard
      controller.playLand('echoing')
      expect(label.textContent).toBe('Choose a land card in a graveyard to copy')
      expect(submit.textContent).toBe('Copy chosen land')
      expect(decline.textContent).toBe('Decline (enter normally)')
      dialog.close()

      // Mode 4: copyLandFromBattlefield
      controller.playLand('vesuva')
      expect(label.textContent).toBe('Choose a land on the battlefield to copy')
      expect(submit.textContent).toBe('Copy chosen land')
      expect(decline.textContent).toBe('Decline (enter untapped)')
      dialog.close()

      // Mode 5: gemstoneCavernsOpeningHand (hides redundant decline button)
      controller.playLand('gemstone')
      expect(label.textContent).toBe('Choose a card from your hand to exile')
      expect(submit.textContent).toBe('Exile card and begin')
      expect(decline.hidden).toBe(true)
      dialog.close()

      // Reopen Mode 6: revealOrTapped — must restore decline visibility and reveal labels
      controller.playLand('reveal-land')
      expect(label.textContent).toBe('Reveal one matching card from your hand')
      expect(submit.textContent).toBe('Reveal and enter untapped')
      expect(decline.hidden).toBe(false)
      expect(decline.textContent).toBe('Decline and enter tapped')
      dialog.close()
    })
  })

  describe('3. Activated ability targeting filters hexproof and shroud (ability-activation-controller.ts)', () => {
    function setupActivationController(
      seats: SeatSnapshot[],
      turnState: TurnState,
    ) {
      const askedOptions: string[][] = []
      const ask = vi.fn(async (request: { options?: string[] }) => {
        if (request.options) askedOptions.push(request.options)
        return null
      })
      const controller = createAbilityActivationController({
        socket: { connected: true, timeout: vi.fn(() => ({ emit: vi.fn() })) } as unknown as Socket,
        activationDialog: { ask } as never,
        promptDialog: { confirm: vi.fn(), chooseOne: vi.fn(), promptText: vi.fn() } as never,
        getSeats: () => seats,
        getTurnState: () => turnState,
        ownedSeat: () => seats.find((seat) => seat.isMine),
        getSeatDisplayName: (seat) => seat.playerName ?? `Player ${seat.id}`,
        showTableNotice: vi.fn(),
        resetCastContext: vi.fn(),
        closeCardContextMenu: vi.fn(),
      })
      return { controller, askedOptions }
    }

    it('filters out opponent hexproof and any shroud creatures, while allowing own hexproof', async () => {
      const source = makeBattlefieldCard('source-1', 'Prodigal Pyromancer', 'Creature — Human Wizard', {
        landActivatedAbilities: [{
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          label: 'Deal 1 damage to target creature',
          targetFilter: 'creature',
        }],
      })
      const ownHexproof = makeBattlefieldCard('own-hex', 'Slippery Bogle', 'Creature — Beast', {
        keywords: ['Hexproof'],
      })
      const ownShroud = makeBattlefieldCard('own-shroud', 'Whispersilk Bear', 'Creature — Bear', {
        keywords: ['Shroud'],
      })
      const oppHexproof = makeBattlefieldCard('opp-hex', 'Gladecover Scout', 'Creature — Elf Scout', {
        keywords: ['Hexproof'],
      })
      const oppShroud = makeBattlefieldCard('opp-shroud', 'Autumn Willow', 'Creature — Avatar', {
        keywords: ['Shroud'],
      })
      const oppNormal = makeBattlefieldCard('opp-normal', 'Grizzly Bears', 'Creature — Bear')

      const seat1 = makeSeat(1, { isMine: true, battlefieldCards: [source, ownHexproof, ownShroud] })
      const seat2 = makeSeat(2, { isMine: false, battlefieldCards: [oppHexproof, oppShroud, oppNormal] })
      const { controller, askedOptions } = setupActivationController([seat1, seat2], makeTurnState())

      await (controller.runLandActivation as any)('source-1', 0, source.landActivatedAbilities![0])

      expect(askedOptions).toHaveLength(1)
      const labels = askedOptions[0]
      expect(labels.some((label) => label.includes('Slippery Bogle'))).toBe(true)
      expect(labels.some((label) => label.includes('Grizzly Bears'))).toBe(true)
      expect(labels.some((label) => label.includes('Gladecover Scout'))).toBe(false)
      expect(labels.some((label) => label.includes('Autumn Willow'))).toBe(false)
      expect(labels.some((label) => label.includes('Whispersilk Bear'))).toBe(false)
    })

    it('respects ignoreOpponentHexproofForTargeting while still blocking shroud', async () => {
      const source = makeBattlefieldCard('source-1', 'Prodigal Pyromancer', 'Creature — Human Wizard', {
        landActivatedAbilities: [{
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          label: 'Deal 1 damage to target creature',
          targetFilter: 'creature',
        }],
      })
      const oppHexproof = makeBattlefieldCard('opp-hex', 'Gladecover Scout', 'Creature — Elf Scout', {
        keywords: ['Hexproof'],
      })
      const oppShroud = makeBattlefieldCard('opp-shroud', 'Autumn Willow', 'Creature — Avatar', {
        keywords: ['Shroud'],
      })

      const seat1 = makeSeat(1, { isMine: true, battlefieldCards: [source] })
      const seat2 = makeSeat(2, { isMine: false, battlefieldCards: [oppHexproof, oppShroud] })
      const turnState = makeTurnState({
        continuousEffects: [{
          id: 'lighthouse',
          controllerSeatId: 1,
          duration: 'untilEndOfTurn',
          operation: { type: 'ignoreOpponentHexproofForTargeting' },
        }] as TurnState['continuousEffects'],
      })
      const { controller, askedOptions } = setupActivationController([seat1, seat2], turnState)

      await (controller.runLandActivation as any)('source-1', 0, source.landActivatedAbilities![0])

      expect(askedOptions).toHaveLength(1)
      const labels = askedOptions[0]
      expect(labels.some((label) => label.includes('Gladecover Scout'))).toBe(true)
      expect(labels.some((label) => label.includes('Autumn Willow'))).toBe(false)
    })

    it('respects server-emitted canIgnoreOpponentHexproof flag on actor seat', async () => {
      const source = makeBattlefieldCard('source-1', 'Prodigal Pyromancer', 'Creature — Human Wizard', {
        landActivatedAbilities: [{
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          label: 'Deal 1 damage to target creature',
          targetFilter: 'creature',
        }],
      })
      const oppHexproof = makeBattlefieldCard('opp-hex', 'Gladecover Scout', 'Creature — Elf Scout', {
        keywords: ['Hexproof'],
      })
      const oppShroud = makeBattlefieldCard('opp-shroud', 'Autumn Willow', 'Creature — Avatar', {
        keywords: ['Shroud'],
      })

      const seat1 = makeSeat(1, { isMine: true, canIgnoreOpponentHexproof: true, battlefieldCards: [source] })
      const seat2 = makeSeat(2, { isMine: false, battlefieldCards: [oppHexproof, oppShroud] })
      const { controller, askedOptions } = setupActivationController([seat1, seat2], makeTurnState())

      await (controller.runLandActivation as any)('source-1', 0, source.landActivatedAbilities![0])

      expect(askedOptions).toHaveLength(1)
      const labels = askedOptions[0]
      expect(labels.some((label) => label.includes('Gladecover Scout'))).toBe(true)
      expect(labels.some((label) => label.includes('Autumn Willow'))).toBe(false)
    })

    it('still allows choosing hexproof or shroud permanents when chooseDamageSource is true', async () => {
      const source = makeBattlefieldCard('source-1', 'Story Circle', 'Enchantment', {
        landActivatedAbilities: [{
          kind: 'ruleSequence',
          manaCost: { generic: 0 },
          label: 'Prevent damage from a chosen source',
          chooseDamageSource: true,
        }],
      })
      const oppHexproof = makeBattlefieldCard('opp-hex', 'Gladecover Scout', 'Creature — Elf Scout', {
        keywords: ['Hexproof'],
      })
      const oppShroud = makeBattlefieldCard('opp-shroud', 'Autumn Willow', 'Creature — Avatar', {
        keywords: ['Shroud'],
      })

      const seat1 = makeSeat(1, { isMine: true, battlefieldCards: [source] })
      const seat2 = makeSeat(2, { isMine: false, battlefieldCards: [oppHexproof, oppShroud] })
      const { controller, askedOptions } = setupActivationController([seat1, seat2], makeTurnState())

      await (controller.runLandActivation as any)('source-1', 0, source.landActivatedAbilities![0])

      expect(askedOptions).toHaveLength(1)
      const labels = askedOptions[0]
      expect(labels.some((label) => label.includes('Gladecover Scout'))).toBe(true)
      expect(labels.some((label) => label.includes('Autumn Willow'))).toBe(true)
    })
  })

  describe('4. Conditional drag-tracking listeners in card-preview.ts', () => {
    it('only attaches global pointermove listener while a drag is active and cleans it up afterward', () => {
      const addSpy = vi.spyOn(window, 'addEventListener')
      const removeSpy = vi.spyOn(window, 'removeEventListener')

      const preview = createCardPreview()
      const card = document.createElement('img')
      document.body.append(card)
      preview.attach(card, 'https://cards.scryfall.io/normal/card.jpg', 'Test Card')

      // Never attached before a drag starts
      expect(addSpy.mock.calls.some(([type]) => type === 'pointermove')).toBe(false)
      expect(addSpy.mock.calls.some(([type]) => type === 'pointerup')).toBe(false)
      expect(addSpy.mock.calls.some(([type]) => type === 'pointercancel')).toBe(false)

      // Start drag -> attaches drag listeners
      card.dispatchEvent(new Event('dragstart', { bubbles: true }))
      expect(addSpy.mock.calls.some(([type]) => type === 'pointermove')).toBe(true)
      expect(addSpy.mock.calls.some(([type]) => type === 'pointerup')).toBe(true)
      expect(addSpy.mock.calls.some(([type]) => type === 'pointercancel')).toBe(true)

      // End drag via pointerup -> detaches drag listeners
      window.dispatchEvent(new Event('pointerup'))
      expect(removeSpy.mock.calls.some(([type]) => type === 'pointermove')).toBe(true)
      expect(removeSpy.mock.calls.some(([type]) => type === 'pointerup')).toBe(true)
      expect(removeSpy.mock.calls.some(([type]) => type === 'pointercancel')).toBe(true)

      // Start drag again and end via pointercancel -> detaches again
      removeSpy.mockClear()
      card.dispatchEvent(new Event('dragstart', { bubbles: true }))
      window.dispatchEvent(new Event('pointercancel'))
      expect(removeSpy.mock.calls.some(([type]) => type === 'pointermove')).toBe(true)

      // Teardown removes remaining window listeners
      removeSpy.mockClear()
      preview.destroy()
      expect(removeSpy.mock.calls.some(([type]) => type === 'keydown')).toBe(true)
      expect(removeSpy.mock.calls.some(([type]) => type === 'dragstart')).toBe(true)
    })
  })
})
