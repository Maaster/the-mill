// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DECISION } from '../server/engine/decisions.mjs'
import { getPendingRulesChoiceForSeat } from '../server/view/visibility-rules.mjs'
import { renderAppShell } from '../src/app-shell.ts'
import type { CardInspectData } from '../src/domain/card-inspect-model.ts'
import { createCombatDialogsController } from '../src/features/combat-dialogs.ts'
import { createEffectDecisionControls } from '../src/features/decision-renderers.ts'
import { createLandController } from '../src/features/land-controller.ts'
import { createDungeonDialog } from '../src/features/library-search-controller.ts'
import { createUnifiedSearchDialogView, isSearchStyleInspection } from '../src/features/library-search-dialog-view.ts'
import { createSpecialActionsController } from '../src/features/special-actions-controller.ts'
import { createSpellCastController } from '../src/features/spell-cast-controller.ts'
import { resolveSpellFaceSelection } from '../src/features/spell-cast-dialog.ts'
import {
  canTargetBattlefieldPermanent,
  canTargetPlayer,
  isPermanentCurrentlyCreature,
} from '../src/features/target-legality-client.ts'
import type { BattlefieldCard, RulesStackObject, SeatSnapshot, TurnState, ZoneCardSnapshot } from '../src/models.ts'
import { createAutoTapDialogController, createPaymentDialogs } from '../src/ui/auto-tap-dialog.ts'
import type { createCardPreview } from '../src/ui/card-preview.ts'
import { createPromptDialog } from '../src/ui/prompt-dialog.ts'

function installDialogPolyfill() {
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      const wasOpen = this.hasAttribute('open')
      this.removeAttribute('open')
      if (wasOpen) this.dispatchEvent(new Event('close'))
    }
  }
}

type FakePreview = ReturnType<typeof createCardPreview> & {
  attached: Map<HTMLElement, { imageUrl: string; name: string; getInspectData?: () => CardInspectData | null }>
}

function createFakeCardPreview(): FakePreview {
  const attached = new Map<HTMLElement, { imageUrl: string; name: string; getInspectData?: () => CardInspectData | null }>()
  let hovered: HTMLElement | null = null
  return {
    attached,
    attach(element: HTMLElement, imageUrl: string, name: string, details?: unknown) {
      const getInspectData = typeof details === 'function'
        ? (details as () => CardInspectData | null)
        : undefined
      attached.set(element, { imageUrl, name, getInspectData })
    },
    getHoveredCard: () => hovered,
    setHoveredCard: (card: HTMLElement | null) => { hovered = card },
    setHost: () => {},
    clearWithin(container: HTMLElement) {
      for (const el of [...attached.keys()]) {
        if (container.contains(el)) attached.delete(el)
      }
    },
    refresh() {},
    destroy() {
      attached.clear()
    },
  }
}

function makeBattlefieldCard(overrides: Partial<BattlefieldCard> = {}): BattlefieldCard {
  return {
    id: 'bf-1',
    name: 'Grizzly Bears',
    imageUrl: '/cards/bears.webp',
    mana_cost: '{1}{G}',
    type_line: 'Creature — Bear',
    oracle_text: 'A classic bear.',
    colors: ['G'],
    x: 50,
    y: 50,
    rotation: 0,
    isFlipped: false,
    isTransformed: false,
    power: '2',
    toughness: '2',
    ...overrides,
  } as unknown as BattlefieldCard
}

function makeZoneCard(overrides: Record<string, unknown> = {}): ZoneCardSnapshot {
  return {
    id: 'hand-1',
    name: 'Lightning Bolt',
    imageUrl: '/cards/bolt.webp',
    mana_cost: '{R}',
    type_line: 'Instant',
    oracle_text: 'Lightning Bolt deals 3 damage to any target.',
    colors: ['R'],
    ...overrides,
  } as unknown as ZoneCardSnapshot
}

function makeSeat(id: number, isMine: boolean, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    playerName: `Player ${id}`,
    occupied: true,
    isMine,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    handCount: 0,
    deckCount: 40,
    sideboardCards: [],
    handCards: [],
    graveyardCards: [],
    exileCards: [],
    phasedOutCards: [],
    battlefieldCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    fetchableBasicLands: [],
    ...overrides,
  } as unknown as SeatSnapshot
}

function makeTurnState(overrides: Partial<TurnState> = {}): TurnState {
  return {
    gameStarted: true,
    turnNumber: 3,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    stack: [],
    attackers: [],
    blockers: [],
    ...overrides,
  } as unknown as TurnState
}

function makeFakeSocket() {
  return {
    connected: true,
    emit: vi.fn(),
    timeout: vi.fn().mockReturnThis(),
    on: vi.fn(),
    off: vi.fn(),
  } as never
}

describe('Unified Targeting, Decision, and Search dialogs', () => {
  beforeEach(() => {
    installDialogPolyfill()
    document.body.innerHTML = renderAppShell()
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  describe('1. Unified Targeting Window & cast-time target legality', () => {
    it('enforces full cast-time permanent and player target legality shields', () => {
      const redSpell = {
        id: 'spell-r',
        name: 'Shock',
        type_line: 'Instant',
        colors: ['R'],
        cmc: 1,
      }
      const legalBear = makeBattlefieldCard({ id: 'bear', name: 'Grizzly Bears' })
      const proRedKnight = makeBattlefieldCard({
        id: 'knight',
        name: 'Silver Knight',
        protections: ['red'],
      })
      const hexproofFromRed = makeBattlefieldCard({
        id: 'hex-r',
        name: 'Cerulean Drake',
        hexproofFrom: ['red'],
      })
      const proLowMv = makeBattlefieldCard({
        id: 'mv-shield',
        name: 'Mistmeadow Skulk',
        protectionFromManaValueAtMost: 2,
      })
      const protectedLand = makeBattlefieldCard({
        id: 'land-1',
        name: 'Sacred Foundry',
        type_line: 'Land — Mountain Plains',
      })
      const impendingOverlord = makeBattlefieldCard({
        id: 'impending-1',
        name: 'Overlord of the Hauntwoods',
        type_line: 'Enchantment Creature — Avatar Horror',
        impendingUntilCounterless: true,
        timeCounters: 3,
      })

      const seat1 = makeSeat(1, true)
      const seat2 = makeSeat(2, false, {
        battlefieldCards: [legalBear, proRedKnight, hexproofFromRed, proLowMv, protectedLand, impendingOverlord],
        controlsTomikLandShield: true,
      })
      const seat3 = makeSeat(3, false, {
        playerHasHexproof: true,
      })
      const seat4 = makeSeat(4, false, {
        playerProtections: ['red'],
      })
      const seats = [seat1, seat2, seat3, seat4]
      const turnState = makeTurnState()

      expect(isPermanentCurrentlyCreature(impendingOverlord)).toBe(false)

      expect(canTargetBattlefieldPermanent(legalBear, seat2, seat1, turnState, false, redSpell, 'spell', seats)).toBe(true)
      expect(canTargetBattlefieldPermanent(proRedKnight, seat2, seat1, turnState, false, redSpell, 'spell', seats)).toBe(false)
      expect(canTargetBattlefieldPermanent(hexproofFromRed, seat2, seat1, turnState, false, redSpell, 'spell', seats)).toBe(false)
      expect(canTargetBattlefieldPermanent(proLowMv, seat2, seat1, turnState, false, redSpell, 'spell', seats)).toBe(false)
      expect(canTargetBattlefieldPermanent(protectedLand, seat2, seat1, turnState, false, redSpell, 'spell', seats)).toBe(false)

      expect(canTargetPlayer(seat1, seat1, turnState, redSpell, 'spell')).toBe(true)
      expect(canTargetPlayer(seat2, seat1, turnState, redSpell, 'spell')).toBe(true)
      expect(canTargetPlayer(seat3, seat1, turnState, redSpell, 'spell')).toBe(false)
      expect(canTargetPlayer(seat4, seat1, turnState, redSpell, 'spell')).toBe(false)
      expect(
        canTargetPlayer(seat2, seat1, makeTurnState({ peaceTalksActive: true }), redSpell, 'spell'),
      ).toBe(false)
    })

    it('separates DECISION choices from TARGETING in #rules-cast-dialog and renders visual player + card tiles with Ctrl-hover', async () => {
      const cardPreview = createFakeCardPreview()
      const commander = makeZoneCard({
        id: 'cmd-2',
        name: "Atraxa, Praetors' Voice",
        type_line: 'Legendary Creature — Phyrexian Angel Horror',
        imageUrl: '/cards/atraxa.webp',
        oracle_text: 'Flying, vigilance, deathtouch, lifelink',
      })
      const legalCreature = makeBattlefieldCard({
        id: 'opp-bear',
        name: 'Runeclaw Bear',
        imageUrl: '/cards/runeclaw.webp',
      })
      const hexproofCreature = makeBattlefieldCard({
        id: 'opp-hex',
        name: 'Slippery Bogle',
        keywords: ['Hexproof'],
      })
      const kickedBurn = makeZoneCard({
        id: 'burst-1',
        name: 'Burst Lightning',
        mana_cost: '{R}',
        type_line: 'Instant',
        colors: ['R'],
        rulesSpell: {
          name: 'Burst Lightning',
          speed: 'instant',
          targetKind: 'creatureOrPlayer',
          kickerCost: { generic: 4 },
        },
      })

      const seat1 = makeSeat(1, true, { handCards: [kickedBurn] })
      const seat2 = makeSeat(2, false, {
        playerName: 'Nissa',
        lifeTotal: 34,
        commanderCard: commander,
        battlefieldCards: [legalCreature, hexproofCreature],
      })
      const seats = [seat1, seat2]
      const turnState = makeTurnState()
      const socket = makeFakeSocket()
      const promptDialog = createPromptDialog(document, {
        getSeats: () => seats,
        getTurnState: () => turnState,
        getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
        cardPreview,
      })
      const autoTapDialog = createAutoTapDialogController(document, cardPreview)

      const controller = createSpellCastController({
        doc: document,
        socket,
        promptDialog,
        autoTapDialog,
        getSeats: () => seats,
        getTurnState: () => turnState,
        ownedSeat: () => seat1,
        getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
        showTableNotice: vi.fn(),
        getLandManaAbilityChoices: () => [],
        isLandManaOptionAvailable: () => false,
        cardPreview,
      })

      controller.openRulesCastDialog(kickedBurn)
      await Promise.resolve()

      const dialog = document.querySelector<HTMLDialogElement>('#rules-cast-dialog')!
      const eyebrow = dialog.querySelector<HTMLElement>('.eyebrow')!
      expect(dialog.hasAttribute('open')).toBe(true)

      // Step 1: Kicker optional cost opens in DECISION step first
      expect(eyebrow.textContent).toBe('DECISION')
      const continueBtn = dialog.querySelector<HTMLButtonElement>('[data-testid="cast-decision-continue"]')!
      expect(continueBtn).toBeTruthy()
      continueBtn.click()
      await Promise.resolve()

      // Step 2: Target selection switches to TARGETING step
      expect(eyebrow.textContent).toBe('TARGETING')
      const tiles = [...dialog.querySelectorAll<HTMLButtonElement>('.target-gallery-card')]
      const labels = tiles.map((tile) => tile.textContent ?? '')

      // Hexproof Slippery Bogle is excluded; legal creature + both players are rendered as visual tiles
      expect(labels.some((text) => text.includes('Slippery Bogle'))).toBe(false)
      expect(labels.some((text) => text.includes('Runeclaw Bear') && text.includes('Nissa'))).toBe(true)
      const nissaTile = tiles.find((tile) => tile.classList.contains('player-target-card') && tile.dataset.targetSeatId === '2')!
      expect(nissaTile).toBeTruthy()
      expect(nissaTile.textContent).toContain('Nissa')
      expect(nissaTile.textContent).toContain('34 life')

      // Ctrl-hover inspect data is attached to both the creature tile and Nissa's commander player tile
      const creatureTile = tiles.find((tile) => tile.dataset.targetCardId === 'opp-bear')!
      expect(cardPreview.attached.get(creatureTile)?.getInspectData?.()?.name).toBe('Runeclaw Bear')
      expect(cardPreview.attached.get(nissaTile)?.getInspectData?.()?.name).toBe("Atraxa, Praetors' Voice")
    })
  })

  describe('2. Unified Decision Window & full non-truncated option texts', () => {
    it('preserves >200-char mode/dilemma texts unabbreviated and renders visual player/card previews', () => {
      const longModeText =
        'Sell Contraband — Pay 1 life: Create a Treasure token. • Buy Information — Pay 2 life: Draw a card. • Hire a Mercenary — Pay 3 life: Create a 3/2 colorless Shapeshifter creature token with changeling (all three modes).'
      expect(longModeText.length).toBeGreaterThan(200)

      const modeDecision = {
        type: 'chooseMode' as const,
        chooserSeatId: 1,
        prompt: 'Choose one or more — Black Market Connections',
        min: 1,
        max: 1,
        options: [{ value: 'all', label: longModeText }],
      }
      expect(DECISION.check(modeDecision, 'decision')).toBeNull()

      const controls = createEffectDecisionControls(modeDecision, vi.fn(), false)
      expect(controls[0]?.textContent).toBe(longModeText)

      // choosePlayer uses visual player tiles when galleryContext is provided
      const cardPreview = createFakeCardPreview()
      const seat1 = makeSeat(1, true, { playerName: 'Jace', lifeTotal: 38 })
      const seat2 = makeSeat(2, false, { playerName: 'Liliana', lifeTotal: 27 })
      const playerDecision = {
        type: 'choosePlayer' as const,
        chooserSeatId: 1,
        prompt: "Council's dilemma — Vote for a player",
        optional: false,
        options: [
          { seatId: 1, name: 'Jace' },
          { seatId: 2, name: 'Liliana' },
        ],
      }
      expect(DECISION.check(playerDecision, 'decision')).toBeNull()
      const playerControls = createEffectDecisionControls(playerDecision, vi.fn(), false, undefined, {
        getSeats: () => [seat1, seat2],
        getTurnState: () => makeTurnState(),
        getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
        cardPreview,
      })
      const gallery = playerControls.find((el) => el.classList.contains('combat-attacker-gallery'))!
      expect(gallery).toBeTruthy()
      expect(gallery.querySelectorAll('.player-target-card')).toHaveLength(2)
      expect(gallery.textContent).toContain('Liliana')
      expect(gallery.textContent).toContain('27 life')
    })

    it('renders Ward payment in unified DECISION chrome with stack-spell Ctrl-hover and Hide/Show Prompt', () => {
      const cardPreview = createFakeCardPreview()
      const wardSpell = makeZoneCard({
        id: 'stack-card-1',
        name: 'Swords to Plowshares',
        imageUrl: '/cards/stp.webp',
        oracle_text: 'Exile target creature.',
      })
      const seat1 = makeSeat(1, true)
      const seats = [seat1]
      const stackItem = {
        id: 'stack-1',
        kind: 'spell',
        label: 'Swords to Plowshares',
        controllerSeatId: 1,
        cardSnapshot: wardSpell,
      } as unknown as RulesStackObject
      const turnState = makeTurnState({
        stack: [stackItem],
        pendingWardPayment: {
          payerSeatId: 1,
          targetStackObjectId: 'stack-1',
          amount: 2,
        } as unknown as TurnState['pendingWardPayment'],
      })

      const paymentDialogs = createPaymentDialogs({
        socket: makeFakeSocket(),
        showTableNotice: vi.fn(),
        galleryContext: {
          getSeats: () => seats,
          getTurnState: () => turnState,
          getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
          cardPreview,
        },
      })
      paymentDialogs.sync(turnState, seat1)

      const wardDialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="ward-payment-title"]')!
      expect(wardDialog.hasAttribute('open')).toBe(true)
      expect(wardDialog.querySelector('.eyebrow')?.textContent).toBe('DECISION')

      const featureBox = wardDialog.querySelector<HTMLElement>('.unified-feature-card-box')!
      expect(featureBox).toBeTruthy()
      expect(cardPreview.attached.get(featureBox)?.getInspectData?.()?.name).toBe('Swords to Plowshares')

      const hideBtn = wardDialog.querySelector<HTMLButtonElement>('[data-testid="dialog-hide-button"]')!
      hideBtn.click()
      expect(wardDialog.hasAttribute('open')).toBe(false)
      const restoreBar = document.querySelector<HTMLElement>('[data-testid="restore-hidden-dialog"]')!
      expect(restoreBar.hidden).toBe(false)
      document.querySelector<HTMLButtonElement>('[data-testid="restore-hidden-dialog-button"]')!.click()
      expect(wardDialog.hasAttribute('open')).toBe(true)

      paymentDialogs.destroy()
    })
  })

  describe('3. Unified Search Window (artwork + name only, legal-only filtering, live filter, Ctrl-hover)', () => {
    it('classifies search vs targeting vs decision pendingRulesChoice uiGroup on the server view', () => {
      const serverSeat1 = {
        id: 1,
        mainDeck: [{ id: 'c1', name: 'Sol Ring', type_line: 'Artifact', imageUrl: '/cards/sol.webp' }],
        exileCards: [{ id: 'c2', name: 'Counterspell', type_line: 'Instant', imageUrl: '/cards/cs.webp' }],
        graveyardCards: [],
        battlefieldCards: [],
        handCards: [],
      }
      const serverSeat2 = {
        id: 2,
        mainDeck: [],
        exileCards: [],
        graveyardCards: [],
        battlefieldCards: [{ id: 'bf-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', imageUrl: '/cards/bears.webp' }],
        handCards: [],
      }
      const seats = [serverSeat1, serverSeat2]

      const librarySearch = getPendingRulesChoiceForSeat(
        serverSeat1,
        {
          chooserSeatId: 1,
          kind: 'effect-decision',
          cardName: 'Demonic Tutor',
          decision: {
            type: 'chooseObjects',
            chooserSeatId: 1,
            prompt: 'Search your library for a card.',
            min: 1,
            max: 1,
            options: [{ id: 'c1', name: 'Sol Ring', seatId: 1 }],
          },
        },
        () => true,
        seats as never,
      )
      expect(librarySearch?.uiGroup).toBe('search')

      const topXDig = getPendingRulesChoiceForSeat(
        serverSeat1,
        {
          chooserSeatId: 1,
          kind: 'effect-decision',
          cardName: 'Impulse',
          decision: {
            type: 'chooseObjects',
            chooserSeatId: 1,
            prompt: 'Look at the top four cards of your library. Put one of them into your hand.',
            min: 1,
            max: 1,
            options: [{ id: 'c2', name: 'Counterspell', seatId: 1 }],
          },
        },
        () => true,
        seats as never,
      )
      expect(topXDig?.uiGroup).toBe('search')

      const targetingChoice = getPendingRulesChoiceForSeat(
        serverSeat1,
        {
          chooserSeatId: 1,
          kind: 'effect-decision',
          procedureId: 'proc-1',
          cardName: 'Flametongue Kavu',
          decision: {
            type: 'chooseObjects',
            chooserSeatId: 1,
            prompt: 'Choose target creature to deal 4 damage to.',
            min: 1,
            max: 1,
            options: [{ id: 'bf-1', name: 'Grizzly Bears', seatId: 2 }],
          },
        },
        () => true,
        seats as never,
        {
          pendingProcedure: {
            id: 'proc-1',
            kind: 'triggerTarget',
            continuation: { frames: [{ pc: 0, steps: [{ do: 'chooseTarget' }] }] },
          },
        } as never,
      )
      expect(targetingChoice?.uiGroup).toBe('targeting')
    })

    it('renders search tiles with artwork + name only, shows live filter when >6 legal cards, and filters Planar Atlas to legal lands', () => {
      const cardPreview = createFakeCardPreview()
      const seat1 = makeSeat(1, true)
      const sevenCards = Array.from({ length: 7 }, (_, i) => ({
        id: `lib-${i}`,
        name: `Forest Variant ${i + 1}`,
        zone: 'library',
        seatId: 1,
        imageUrl: `/cards/forest-${i}.webp`,
        cardSnapshot: makeZoneCard({
          id: `lib-${i}`,
          name: `Forest Variant ${i + 1}`,
          type_line: 'Basic Land — Forest',
          imageUrl: `/cards/forest-${i}.webp`,
        }),
      }))

      const searchControls = createEffectDecisionControls(
        {
          type: 'chooseObjects',
          chooserSeatId: 1,
          prompt: 'Search your library for a Forest card.',
          min: 1,
          max: 1,
          options: sevenCards,
        },
        vi.fn(),
        false,
        undefined,
        {
          getSeats: () => [seat1],
          getTurnState: () => makeTurnState(),
          getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
          cardPreview,
        },
        'search',
      )

      const filterInput = searchControls.find((el) => el.classList.contains('unified-search-filter')) as HTMLInputElement
      expect(filterInput).toBeTruthy()
      const gallery = searchControls.find((el) => el.classList.contains('combat-attacker-gallery'))!
      const tiles = [...gallery.querySelectorAll<HTMLElement>('.target-gallery-card')]
      expect(tiles).toHaveLength(7)

      // Artwork + name ONLY (no owner line or stats meta line in single-zone search)
      expect(tiles[0]!.querySelector('img')).toBeTruthy()
      expect(tiles[0]!.querySelector('.combat-attacker-name')?.textContent).toBe('Forest Variant 1')
      expect(tiles[0]!.querySelector('.combat-attacker-owner')).toBeNull()
      expect(tiles[0]!.querySelector('.combat-attacker-meta')).toBeNull()
      expect(cardPreview.attached.get(tiles[0]!)?.getInspectData?.()?.name).toBe('Forest Variant 1')

      // Live search filter hides non-matching legal tiles
      filterInput.value = 'Variant 7'
      filterInput.dispatchEvent(new Event('input'))
      expect(tiles.filter((t) => !t.hidden)).toHaveLength(1)
      expect(tiles[6]!.hidden).toBe(false)

      // Planar Atlas top-X dig shows ONLY legal land cards in #landcycling-dialog
      const landcyclingDialog = document.querySelector<HTMLDialogElement>('#landcycling-dialog')!
      const view = createUnifiedSearchDialogView({
        dialog: landcyclingDialog,
        eyebrowEl: document.querySelector<HTMLElement>('#landcycling-eyebrow'),
        titleEl: document.querySelector<HTMLHeadingElement>('#landcycling-title')!,
        statusEl: document.querySelector<HTMLOutputElement>('#landcycling-status')!,
        filterInput: document.querySelector<HTMLInputElement>('#landcycling-filter'),
        cardsContainer: document.querySelector<HTMLDivElement>('#landcycling-card-choices')!,
        failButton: document.querySelector<HTMLButtonElement>('#landcycling-fail-to-find')!,
        declineButton: document.querySelector<HTMLButtonElement>('#landcycling-decline-search')!,
        ownedSeat: () => seat1,
        cardPreview,
      })

      const planarInspection = {
        mode: 'planarAtlas' as const,
        cards: [
          { id: 'top-0', cardName: 'Counterspell', imageUrl: '/cards/cs.webp', isLand: false },
          { id: 'top-1', cardName: 'Island', imageUrl: '/cards/island.webp', isLand: true },
        ],
        placements: [null, null],
        choiceOrder: [],
      }
      expect(isSearchStyleInspection(planarInspection)).toBe(true)
      const pickedIndexes: number[] = []
      view.renderSearchInspectionDialog(planarInspection, false, (idx) => pickedIndexes.push(idx))

      const planarTiles = [...document.querySelectorAll<HTMLButtonElement>('#landcycling-card-choices .target-gallery-card')]
      expect(planarTiles).toHaveLength(1)
      expect(planarTiles[0]!.textContent).toBe('Island')
      planarTiles[0]!.click()
      expect(pickedIndexes).toEqual([1])
    })
  })

  describe('4. Universal Hide / Show Prompt & Ctrl-hover across Combat, Camouflage, Land-Mana, and Auto-Tap', () => {
    it('supports Hide / Show Prompt while preserving pending state in Combat, Camouflage, Land-Mana, and Auto-Tap dialogs', () => {
      const cardPreview = createFakeCardPreview()
      const attacker = makeBattlefieldCard({ id: 'atk-1', name: 'Serra Angel', power: '4', toughness: '4' })
      const blocker1 = makeBattlefieldCard({ id: 'blk-1', name: 'Llanowar Elves', power: '1', toughness: '1' })
      const blocker2 = makeBattlefieldCard({ id: 'blk-2', name: 'Elvish Mystic', power: '1', toughness: '1' })
      const manaLand = makeBattlefieldCard({
        id: 'land-m1',
        name: "Survivors' Encampment",
        type_line: 'Land',
        landManaAbilityOptions: [
          { colors: ['colorless'] },
          { colors: ['white'], tapCreatureForMana: true },
        ] as unknown as BattlefieldCard['landManaAbilityOptions'],
      })

      const seat1 = makeSeat(1, true, {
        playerName: 'Ajani',
        battlefieldCards: [attacker, blocker1, blocker2, manaLand],
      })
      const seat2 = makeSeat(2, false, {
        playerName: 'Bolas',
        lifeTotal: 19,
        battlefieldCards: [makeBattlefieldCard({ id: 'opp-atk', name: 'Shivan Dragon' })],
      })
      const seats = [seat1, seat2]
      const turnState = makeTurnState({
        step: 'declareBlockers',
        attackers: [
          { cardId: 'atk-1', defenderSeatId: 2, blockerOrder: ['blk-1', 'blk-2'] },
          { cardId: 'opp-atk', defenderSeatId: 1 },
        ] as unknown as TurnState['attackers'],
        blockers: [
          { cardId: 'blk-1', attackerId: 'atk-1' },
          { cardId: 'blk-2', attackerId: 'atk-1' },
        ] as unknown as TurnState['blockers'],
      })
      const socket = makeFakeSocket()
      const galleryContext = {
        getSeats: () => seats,
        getTurnState: () => turnState,
        getSeatDisplayName: (s: Pick<SeatSnapshot, 'id' | 'playerName'>) => s.playerName ?? `Seat ${s.id}`,
        cardPreview,
      }

      // Combat Choice Dialog: visual player defender tile + Hide / Show Prompt preserves pendingCombatChoice
      const combatDialogs = createCombatDialogsController({
        doc: document,
        socket,
        getSeats: () => seats,
        getTurnState: () => turnState,
        ownedSeat: () => seat1,
        getSeatDisplayName: galleryContext.getSeatDisplayName,
        showTableNotice: vi.fn(),
        cardPreview,
      })
      combatDialogs.openCombatChoice('attacker', 'atk-1')
      const combatChoiceDialog = document.querySelector<HTMLDialogElement>('#combat-choice-dialog')!
      expect(combatChoiceDialog.hasAttribute('open')).toBe(true)
      expect(combatChoiceDialog.querySelector('.player-target-card')?.textContent).toContain('19 life')

      combatChoiceDialog.querySelector<HTMLButtonElement>('[data-testid="dialog-hide-button"]')!.click()
      expect(combatChoiceDialog.hasAttribute('open')).toBe(false)
      document.querySelector<HTMLButtonElement>('[data-testid="restore-hidden-dialog-button"]')!.click()
      expect(combatChoiceDialog.hasAttribute('open')).toBe(true)
      expect(document.querySelector<HTMLSelectElement>('#combat-choice-select')!.value).toBe('player:2')
      document.querySelector<HTMLButtonElement>('#combat-choice-close')!.click()

      // Combat Order Dialog: blocker thumbnails + Ctrl-hover + Hide button
      combatDialogs.openCombatOrderDialog()
      const combatOrderDialog = document.querySelector<HTMLDialogElement>('#combat-order-dialog')!
      expect(combatOrderDialog.hasAttribute('open')).toBe(true)
      expect(combatOrderDialog.querySelector('[data-testid="dialog-hide-button"]')).toBeTruthy()
      const orderRow = combatOrderDialog.querySelector<HTMLElement>('#combat-order-list li')!
      expect(orderRow.querySelector('img.unified-divide-thumb')).toBeTruthy()
      expect(cardPreview.attached.get(orderRow)?.getInspectData?.()?.name).toBe('Llanowar Elves')
      document.querySelector<HTMLButtonElement>('#combat-order-close')!.click()

      // Land-Mana Dialog: Hide / Show Prompt preserves pendingLandManaChoice + visual creature tiles
      const promptDialog = createPromptDialog(document, galleryContext)
      const autoTapDialog = createAutoTapDialogController(document, cardPreview, galleryContext)
      const landController = createLandController({
        doc: document,
        socket,
        promptDialog,
        getSeats: () => seats,
        getTurnState: () => turnState,
        ownedSeat: () => seat1,
        showTableNotice: vi.fn(),
        onCastSpellFace: vi.fn(),
        galleryContext,
      })
      landController.requestLandManaChoice('land-m1', manaLand.landManaAbilityOptions!)
      const landManaDialog = document.querySelector<HTMLDialogElement>('#land-mana-choice-dialog')!
      expect(landManaDialog.hasAttribute('open')).toBe(true)
      const manaSelect = document.querySelector<HTMLSelectElement>('#land-mana-choice-select')!
      manaSelect.value = '1'
      manaSelect.dispatchEvent(new Event('change'))
      expect(landManaDialog.querySelectorAll('.target-gallery-card').length).toBeGreaterThan(0)
      landManaDialog.querySelector<HTMLButtonElement>('[data-testid="dialog-hide-button"]')!.click()
      expect(landManaDialog.hasAttribute('open')).toBe(false)
      document.querySelector<HTMLButtonElement>('[data-testid="restore-hidden-dialog-button"]')!.click()
      expect(landManaDialog.hasAttribute('open')).toBe(true)
      document.querySelector<HTMLButtonElement>('#land-mana-choice-close')!.click()

      // Camouflage Dialog: creature thumbnails + Ctrl-hover + Hide button
      const specialActions = createSpecialActionsController({
        doc: document,
        socket,
        autoTapDialog,
        getSeats: () => seats,
        getTurnState: () => turnState,
        ownedSeat: () => seat1,
        getSeatDisplayName: galleryContext.getSeatDisplayName,
        showTableNotice: vi.fn(),
        getLandManaAbilityChoices: () => [],
        isLandManaOptionAvailable: () => false,
        galleryContext,
      })
      specialActions.openCamouflageDialog()
      const camouflageDialog = document.querySelector<HTMLDialogElement>('#camouflage-piles-dialog')!
      expect(camouflageDialog.hasAttribute('open')).toBe(true)
      expect(camouflageDialog.querySelector('[data-testid="dialog-hide-button"]')).toBeTruthy()
      const camoRow = camouflageDialog.querySelector<HTMLElement>('.camouflage-blocker-row')!
      expect(camoRow.querySelector('img.unified-divide-thumb')).toBeTruthy()
      expect(cardPreview.attached.get(camoRow)?.getInspectData?.()?.name).toBeTruthy()
      specialActions.closeCamouflageDialog()
    })

    it('unifies retargeting (changeTargets), continuation-held top-N digs (Choco), multi-zone search prefixes, Discover/Madness chrome, and card-backed promptDialog.confirm', async () => {
      const cardPreview = createFakeCardPreview()
      const serverSeat1 = {
        id: 1,
        mainDeck: [{ id: 'lib-cr', name: 'Elvish Visionary', type_line: 'Creature — Elf Shaman', imageUrl: '/cards/vis.webp' }],
        graveyardCards: [{ id: 'gy-sr', name: 'Excalibur', type_line: 'Legendary Artifact — Equipment', imageUrl: '/cards/exc.webp' }],
        battlefieldCards: [{ id: 'bf-bear', name: 'Grizzly Bears', type_line: 'Creature — Bear', imageUrl: '/cards/bears.webp' }],
        handCards: [],
        exileCards: [],
      }
      const serverSeat2 = {
        id: 2,
        playerName: 'Nissa',
        mainDeck: [],
        graveyardCards: [],
        battlefieldCards: [],
        handCards: [],
        exileCards: [],
      }
      const serverSeats = [serverSeat1, serverSeat2]

      // 1) Deflecting Swat / Bolt Bend changeTargets -> uiGroup 'targeting' with card:, seat:, stack: option previews
      const retargetTurnState = {
        stack: [
          {
            id: 'swat-stack',
            controllerSeatId: 1,
            instructions: [
              {
                effectContinuation: {
                  frames: [{ pc: 0, steps: [{ op: 'changeTargets', stackObject: 'bolt-stack', mode: 'change' }] }],
                },
              },
            ],
          },
          {
            id: 'bolt-stack',
            controllerSeatId: 2,
            cardSnapshot: { id: 'bolt-card', name: 'Lightning Bolt', type_line: 'Instant', imageUrl: '/cards/bolt.webp' },
          },
        ],
      }
      const retargetChoice = getPendingRulesChoiceForSeat(
        serverSeat1,
        {
          chooserSeatId: 1,
          kind: 'effect-decision',
          stackObjectId: 'swat-stack',
          instructionIndex: 0,
          decision: {
            type: 'chooseOption',
            chooserSeatId: 1,
            prompt: 'Change the target of Lightning Bolt.',
            options: [
              { value: 'card:bf-bear', label: 'Change the target to Grizzly Bears' },
              { value: 'seat:2', label: 'Change the target to Nissa' },
              { value: 'stack:bolt-stack', label: 'Change the target to Lightning Bolt' },
            ],
          },
        },
        () => true,
        serverSeats as never,
        retargetTurnState as never,
      )
      expect(retargetChoice?.uiGroup).toBe('targeting')
      expect(retargetChoice?.decision.options[0].imageUrl).toBe('/cards/bears.webp')
      expect(retargetChoice?.decision.options[1].seatId).toBe(2)
      expect(retargetChoice?.decision.options[2].imageUrl).toBe('/cards/bolt.webp')

      // Client renders visual card + player + stack tiles for changeTargets options
      const clientSeat1 = makeSeat(1, true, { battlefieldCards: [makeBattlefieldCard({ id: 'bf-bear', name: 'Grizzly Bears' })] })
      const clientSeat2 = makeSeat(2, false, { playerName: 'Nissa', lifeTotal: 31 })
      const clientTurnState = makeTurnState({
        stack: [
          {
            id: 'bolt-stack',
            kind: 'spell',
            label: 'Lightning Bolt',
            controllerSeatId: 2,
            cardSnapshot: makeZoneCard({ id: 'bolt-card', name: 'Lightning Bolt', imageUrl: '/cards/bolt.webp' }),
          } as unknown as RulesStackObject,
        ],
      })
      const galleryContext = {
        getSeats: () => [clientSeat1, clientSeat2],
        getTurnState: () => clientTurnState,
        getSeatDisplayName: (s: Pick<SeatSnapshot, 'id' | 'playerName'>) => s.playerName ?? `Seat ${s.id}`,
        cardPreview,
      }
      const retargetControls = createEffectDecisionControls(
        retargetChoice!.decision,
        vi.fn(),
        false,
        undefined,
        galleryContext,
        'targeting',
      )
      const retargetGallery = retargetControls.find((el) => el.classList.contains('combat-attacker-gallery'))!
      expect(retargetGallery.querySelectorAll('.target-gallery-card')).toHaveLength(3)
      expect(retargetGallery.querySelector('.player-target-card')?.textContent).toContain('31 life')

      // 2) Choco popped top-N cards in continuation frame.state.looked -> uiGroup 'search' with cardSnapshot hydrated
      const chocoTurnState = {
        stack: [
          {
            id: 'choco-stack',
            controllerSeatId: 1,
            instructions: [
              {
                effectContinuation: {
                  frames: [
                    {
                      pc: 0,
                      steps: [{ op: 'p64dChocoDig', amountBinding: 'n' }],
                      state: {
                        phase: 'hand',
                        looked: [{ id: 'popped-1', name: 'Birds of Paradise', type_line: 'Creature — Bird', imageUrl: '/cards/bop.webp' }],
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }
      const chocoChoice = getPendingRulesChoiceForSeat(
        serverSeat1,
        {
          chooserSeatId: 1,
          kind: 'effect-decision',
          stackObjectId: 'choco-stack',
          instructionIndex: 0,
          decision: {
            type: 'chooseObjects',
            chooserSeatId: 1,
            prompt: 'Choco: You may put one of the looked-at cards into your hand.',
            min: 0,
            max: 1,
            options: [{ id: 'popped-1', name: 'Birds of Paradise', seatId: 1 }],
          },
        },
        () => true,
        serverSeats as never,
        chocoTurnState as never,
      )
      expect(chocoChoice?.uiGroup).toBe('search')
      expect(chocoChoice?.decision.options[0].imageUrl).toBe('/cards/bop.webp')
      expect(chocoChoice?.decision.options[0].cardSnapshot?.name).toBe('Birds of Paradise')

      // 3) Celestial Reunion (__decline__) and multi-zone search (graveyard:id) -> uiGroup 'search' + preview
      const multiZoneTurnState = {
        stack: [
          {
            id: 'shaun-stack',
            controllerSeatId: 1,
            instructions: [
              {
                effectContinuation: {
                  frames: [{ pc: 0, steps: [{ op: 'p64aSearchMultiZoneNamedToBattlefield', cardName: 'Excalibur' }] }],
                },
              },
            ],
          },
        ],
      }
      const multiZoneChoice = getPendingRulesChoiceForSeat(
        serverSeat1,
        {
          chooserSeatId: 1,
          kind: 'effect-decision',
          stackObjectId: 'shaun-stack',
          instructionIndex: 0,
          decision: {
            type: 'chooseOption',
            chooserSeatId: 1,
            prompt: 'Put a card named Excalibur onto the battlefield?',
            options: [
              { value: 'graveyard:gy-sr', label: 'Excalibur (graveyard)' },
              { value: 'decline', label: 'Find nothing' },
            ],
          },
        },
        () => true,
        serverSeats as never,
        multiZoneTurnState as never,
      )
      expect(multiZoneChoice?.uiGroup).toBe('search')
      expect(multiZoneChoice?.decision.options[0].imageUrl).toBe('/cards/exc.webp')
      expect(multiZoneChoice?.decision.options[0].zone).toBe('graveyard')

      // 4) #discover-dialog shares unified combat-choice-dialog + unified-decision-dialog chrome & promptDialog.confirm renders card feature box
      const discoverDialog = document.querySelector<HTMLDialogElement>('#discover-dialog')!
      expect(discoverDialog.classList.contains('combat-choice-dialog')).toBe(true)
      expect(discoverDialog.classList.contains('unified-decision-dialog')).toBe(true)

      const promptDialog = createPromptDialog(document, galleryContext)
      const shockLand = makeZoneCard({
        id: 'shock-1',
        name: 'Breeding Pool',
        type_line: 'Land — Forest Island',
        imageUrl: '/cards/pool.webp',
      })
      const confirmPromise = promptDialog.confirm('Breeding Pool', 'Pay 2 life to have Breeding Pool enter untapped?', {
        card: shockLand,
        zoneLabel: 'hand',
      })
      const promptEl = document.querySelector<HTMLDialogElement>('[data-testid="prompt-dialog"]')!
      expect(promptEl.querySelector('.eyebrow')?.textContent).toBe('DECISION')
      const feature = promptEl.querySelector<HTMLElement>('.unified-feature-card-box')!
      expect(feature).toBeTruthy()
      expect(feature.textContent).toContain('Breeding Pool')
      expect(cardPreview.attached.get(feature)?.getInspectData?.()?.name).toBe('Breeding Pool')
      promptEl.querySelector<HTMLButtonElement>('[data-testid="prompt-confirm"]')!.click()
      expect(await confirmPromise).toBe(true)
    })

    it('projects selected multi-face characteristics (Adventure, Split), per-seat shroud/cast-turn shields, Dungeon Hide/Restore, combat dblclick submit, and sanitized face-down gallery tiles', async () => {
      const cardPreview = createFakeCardPreview()

      // 1) Multi-face Adventure (Bonecrusher Giant // Stomp) & Split (Fire // Ice) face projection
      const bonecrusher = makeZoneCard({
        id: 'adv-1',
        name: 'Bonecrusher Giant // Stomp',
        type_line: 'Creature — Giant // Instant — Adventure',
        mana_cost: '{2}{R} // {1}{R}',
        cmc: 3,
        colors: ['R'],
        card_faces: [
          { name: 'Bonecrusher Giant', type_line: 'Creature — Giant', mana_cost: '{2}{R}', power: '4', toughness: '3' },
          { name: 'Stomp', type_line: 'Instant — Adventure', mana_cost: '{1}{R}' },
        ],
        rulesSpell: {
          name: 'Bonecrusher Giant',
          speed: 'sorcery',
          spellFaces: [
            null,
            { name: 'Stomp', speed: 'instant', targetKind: 'creatureOrPlayer' },
          ],
        },
      })
      const fireIce = makeZoneCard({
        id: 'split-1',
        name: 'Fire // Ice',
        type_line: 'Instant // Instant',
        mana_cost: '{1}{R} // {1}{U}',
        cmc: 4,
        colors: ['R', 'U'],
        card_faces: [
          { name: 'Fire', type_line: 'Instant', mana_cost: '{1}{R}' },
          { name: 'Ice', type_line: 'Instant', mana_cost: '{1}{U}' },
        ],
        rulesSpell: {
          name: 'Fire // Ice',
          speed: 'instant',
          splitFaces: [
            { name: 'Fire', speed: 'instant', targetKind: 'creatureOrPlayer' },
            { name: 'Ice', speed: 'instant', targetKind: 'permanent' },
          ],
        },
      })

      const pickSecondFace = {
        chooseOne: vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0),
      } as never
      const stompResolved = await resolveSpellFaceSelection(bonecrusher, 'hand', pickSecondFace, vi.fn())
      expect(stompResolved?.adventureFaceIndex).toBe(1)
      expect(stompResolved?.card.type_line).toBe('Instant — Adventure')
      expect(stompResolved?.card.cmc).toBe(2)
      expect(stompResolved?.card.colors).toEqual(['R'])

      const fireResolved = await resolveSpellFaceSelection(fireIce, 'hand', pickSecondFace, vi.fn())
      expect(fireResolved?.splitFaceIndex).toBe(0)
      expect(fireResolved?.card.name).toBe('Fire')
      expect(fireResolved?.card.cmc).toBe(2)
      expect(fireResolved?.card.colors).toEqual(['R'])

      const seat1 = makeSeat(1, true)
      const proCreatures = makeBattlefieldCard({ id: 'pro-cr', name: 'Beloved Chaplain', protections: ['creatures'] })
      const proBlue = makeBattlefieldCard({ id: 'pro-u', name: 'Goblin Piledriver', protections: ['blue'] })
      const proMulti = makeBattlefieldCard({ id: 'pro-mc', name: 'Soldier of the Pantheon', protections: ['multicolored'] })
      const proMono = makeBattlefieldCard({ id: 'pro-mono', name: 'Guardian of the Guildpact', protections: ['monocolored'] })
      const proMv3 = makeBattlefieldCard({ id: 'pro-mv3', name: ' Serra Avatar Shielded', protectionFromManaValueAtMost: 3 })
      const seat2 = makeSeat(2, false, {
        battlefieldCards: [proCreatures, proBlue, proMulti, proMono, proMv3],
      })
      const turnState = makeTurnState()

      // Stomp is an Instant (MV 2), so protection from creatures does NOT block it
      expect(canTargetBattlefieldPermanent(proCreatures, seat2, seat1, turnState, true, stompResolved!.card, 'spell')).toBe(true)
      // Fire is Red monocolored (MV 2): legal vs pro-blue and pro-multicolored, blocked by pro-monocolored and pro-MV<=3
      expect(canTargetBattlefieldPermanent(proBlue, seat2, seat1, turnState, true, fireResolved!.card, 'spell')).toBe(true)
      expect(canTargetBattlefieldPermanent(proMulti, seat2, seat1, turnState, true, fireResolved!.card, 'spell')).toBe(true)
      expect(canTargetBattlefieldPermanent(proMono, seat2, seat1, turnState, true, fireResolved!.card, 'spell')).toBe(false)
      expect(canTargetBattlefieldPermanent(proMv3, seat2, seat1, turnState, true, fireResolved!.card, 'spell')).toBe(false)

      // 2) Autumn Willow per-seat shroud bypass, Emrakul spellsAndCastThisTurn, and color-word cantBeTargetedBy filter
      const autumnWillow = makeBattlefieldCard({
        id: 'willow',
        name: 'Autumn Willow',
        keywords: ['Shroud'],
        shroudBypassedForViewer: true,
      })
      const normalShroud = makeBattlefieldCard({
        id: 'shroud-1',
        name: 'Blastoderm',
        keywords: ['Shroud'],
      })
      const emrakul = makeBattlefieldCard({
        id: 'emrakul',
        name: 'Emrakul, the Promised End',
        protections: ['spells and from permanents that were cast this turn', { kind: 'spellsAndCastThisTurn' }],
      })
      const colorWordRestricted = makeBattlefieldCard({
        id: 'cant-u',
        name: 'Skylasher',
        cantBeTargetedBy: [{ sourceFilter: { hasColor: 'U' } }],
      })
      const playedLandThisTurn = { id: 'karakas', name: 'Karakas', type_line: 'Legendary Land', enteredTurnNumber: 3, wasCast: false }
      const castPermThisTurn = { id: 'chup', name: 'Ravenous Chupacabra', type_line: 'Creature — Beast Horror', enteredTurnNumber: 3, wasCast: true }
      const blueWordSource = { id: 'lace-perm', name: 'Prodigal Sorcerer', type_line: 'Creature — Human Wizard', colors: ['blue'] }

      expect(canTargetBattlefieldPermanent(autumnWillow, seat2, seat1, turnState, false, playedLandThisTurn, 'activatedAbility')).toBe(true)
      expect(canTargetBattlefieldPermanent(normalShroud, seat2, seat1, turnState, false, playedLandThisTurn, 'activatedAbility')).toBe(false)
      expect(canTargetBattlefieldPermanent(emrakul, seat2, seat1, turnState, false, playedLandThisTurn, 'activatedAbility')).toBe(true)
      expect(canTargetBattlefieldPermanent(emrakul, seat2, seat1, turnState, false, castPermThisTurn, 'activatedAbility')).toBe(false)
      expect(canTargetBattlefieldPermanent(colorWordRestricted, seat2, seat1, turnState, false, blueWordSource, 'activatedAbility')).toBe(false)

      // 3) #dungeon-room-dialog Hide / Show Prompt survives real 'close' event dispatch
      const dungeonCard = makeBattlefieldCard({
        id: 'dng-1',
        name: 'Lost Mine of Phandelver',
        type_line: 'Dungeon',
        oracle_text: 'Cave Entrance — Scry 1. (Leads to: Goblin Lair, Mine Tunnels)\nGoblin Lair — Create a 1/1 Goblin.\nMine Tunnels — Create a Treasure.\nDark Pool — Each opponent loses 1 life.',
        dungeonRoom: 0,
      })
      const dngSeat1 = makeSeat(1, true, { battlefieldCards: [dungeonCard] })
      const emitSetDungeonRoom = vi.fn().mockResolvedValue({ ok: true })
      const dungeonCtrl = createDungeonDialog({
        socket: makeFakeSocket(),
        cardPreview,
        getSeats: () => [dngSeat1],
        getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
        showTableNotice: vi.fn(),
        emitSetDungeonRoom,
      })
      dungeonCtrl.openDungeonRoomDialog(dngSeat1, dungeonCard)
      const dungeonDialog = document.querySelector<HTMLDialogElement>('#dungeon-room-dialog')!
      expect(dungeonDialog.hasAttribute('open')).toBe(true)
      dungeonDialog.querySelector<HTMLButtonElement>('[data-testid="dialog-hide-button"]')!.click()
      expect(dungeonDialog.hasAttribute('open')).toBe(false)
      const restoreBar = document.querySelector<HTMLElement>('[data-testid="restore-hidden-dialog"]')!
      expect(restoreBar.hidden).toBe(false)
      document.querySelector<HTMLButtonElement>('[data-testid="restore-hidden-dialog-button"]')!.click()
      expect(dungeonDialog.hasAttribute('open')).toBe(true)
      dungeonDialog.querySelector<HTMLButtonElement>('.dungeon-room-choice')?.click()
      expect(emitSetDungeonRoom).toHaveBeenCalledWith('dng-1', 0)
      document.querySelector<HTMLButtonElement>('#dungeon-room-close')!.click()

      // 4) Combat defender player tile double-click submits declare-attacker & Land-Mana selects initial creature tile
      const combatSocket = {
        connected: true,
        emit: vi.fn(),
        timeout: vi.fn().mockReturnThis(),
      } as never
      const atkSeat1 = makeSeat(1, true, {
        battlefieldCards: [
          makeBattlefieldCard({ id: 'atk-x', name: 'Savannah Lions' }),
          makeBattlefieldCard({
            id: 'encamp',
            name: "Survivors' Encampment",
            type_line: 'Land',
            landManaAbilityOptions: [
              { colors: ['colorless'] },
              { colors: ['white'], tapCreatureForMana: true },
            ] as unknown as BattlefieldCard['landManaAbilityOptions'],
          }),
        ],
      })
      const defSeat2 = makeSeat(2, false, { playerName: 'Chandra', lifeTotal: 25 })
      const combatSeats = [atkSeat1, defSeat2]
      const combatTurnState = makeTurnState({ step: 'declareAttackers' })
      const combatDialogs = createCombatDialogsController({
        doc: document,
        socket: combatSocket,
        getSeats: () => combatSeats,
        getTurnState: () => combatTurnState,
        ownedSeat: () => atkSeat1,
        getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
        showTableNotice: vi.fn(),
        cardPreview,
      })
      combatDialogs.openCombatChoice('attacker', 'atk-x')
      const playerDefTile = document.querySelector<HTMLButtonElement>('#combat-choice-dialog .player-target-card')!
      expect(playerDefTile).toBeTruthy()
      playerDefTile.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      expect((combatSocket as unknown as { emit: ReturnType<typeof vi.fn> }).emit).toHaveBeenCalledWith(
        'declare-attacker',
        expect.objectContaining({ cardId: 'atk-x', defenderSeatId: 2 }),
        expect.any(Function),
      )
      document.querySelector<HTMLButtonElement>('#combat-choice-close')!.click()

      const galleryContext = {
        getSeats: () => combatSeats,
        getTurnState: () => combatTurnState,
        getSeatDisplayName: (s: Pick<SeatSnapshot, 'id' | 'playerName'>) => s.playerName ?? `Seat ${s.id}`,
        cardPreview,
      }
      const landCtrl = createLandController({
        doc: document,
        socket: combatSocket,
        promptDialog: createPromptDialog(document, galleryContext),
        getSeats: () => combatSeats,
        getTurnState: () => combatTurnState,
        ownedSeat: () => atkSeat1,
        showTableNotice: vi.fn(),
        onCastSpellFace: vi.fn(),
        galleryContext,
      })
      landCtrl.requestLandManaChoice('encamp', atkSeat1.battlefieldCards[1]!.landManaAbilityOptions!)
      const landManaSelect = document.querySelector<HTMLSelectElement>('#land-mana-choice-select')!
      landManaSelect.value = '1'
      landManaSelect.dispatchEvent(new Event('change'))
      const firstCreatureTile = document.querySelector<HTMLButtonElement>('#land-mana-choice-dialog .target-gallery-card')!
      expect(firstCreatureTile.classList.contains('is-selected')).toBe(true)
      document.querySelector<HTMLButtonElement>('#land-mana-choice-close')!.click()

      // 5) Opponent face-down creature renders as a sanitized card-back gallery tile & modal Continue requires mode selection
      const oppMorph = makeBattlefieldCard({
        id: 'opp-morph',
        name: 'Willbender',
        imageUrl: '/cards/willbender.webp',
        oracle_text: 'Morph {1}{U}',
        isFlipped: true,
      })
      const modalSpell = makeZoneCard({
        id: 'charm-1',
        name: 'Test Charm',
        type_line: 'Instant',
        colors: ['R'],
        rulesSpell: {
          name: 'Test Charm',
          speed: 'instant',
          targetKind: 'creature',
          modes: [
            { label: 'Deal 2 damage to target creature', targetKind: 'creature' },
            { label: 'Target creature gains haste', targetKind: 'creature' },
          ],
        },
      })
      const morphSeats = [
        makeSeat(1, true, { handCards: [modalSpell] }),
        makeSeat(2, false, { playerName: 'Teferi', battlefieldCards: [oppMorph] }),
      ]
      const castCtrl = createSpellCastController({
        doc: document,
        socket: combatSocket,
        promptDialog: createPromptDialog(document, {
          getSeats: () => morphSeats,
          getTurnState: () => turnState,
          getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
          cardPreview,
        }),
        autoTapDialog: createAutoTapDialogController(document, cardPreview),
        getSeats: () => morphSeats,
        getTurnState: () => turnState,
        ownedSeat: () => morphSeats[0],
        getSeatDisplayName: (s) => s.playerName ?? `Seat ${s.id}`,
        showTableNotice: vi.fn(),
        getLandManaAbilityChoices: () => [],
        isLandManaOptionAvailable: () => false,
        cardPreview,
      })
      castCtrl.openRulesCastDialog(modalSpell)
      await Promise.resolve()

      const castDialog = document.querySelector<HTMLDialogElement>('#rules-cast-dialog')!
      const continueBtn = castDialog.querySelector<HTMLButtonElement>('[data-testid="cast-decision-continue"]')!
      // Clicking Continue with 0 modes selected stays on DECISION and shows validation prompt
      continueBtn.click()
      await Promise.resolve()
      expect(castDialog.querySelector('.eyebrow')?.textContent).toBe('DECISION')
      expect(document.querySelector('#rules-cast-status')?.textContent).toContain('Choose a mode')

      // Selecting mode 0 and clicking Continue switches to TARGETING and shows sanitized Face-down creature tile
      const modeRadio = castDialog.querySelector<HTMLInputElement>('input[name="rules-cast-mode"]')!
      modeRadio.checked = true
      modeRadio.dispatchEvent(new Event('change', { bubbles: true }))
      continueBtn.click()
      await Promise.resolve()

      expect(castDialog.querySelector('.eyebrow')?.textContent).toBe('TARGETING')
      const morphTile = castDialog.querySelector<HTMLButtonElement>('.combat-attacker-gallery .target-gallery-card')!
      expect(morphTile).toBeTruthy()
      expect(morphTile.textContent).toContain('Face-down creature')
      expect(morphTile.textContent).not.toContain('Willbender')
      expect(morphTile.querySelector('img')?.getAttribute('src')).toBe('/card-back.webp')
      expect(cardPreview.attached.get(morphTile)?.getInspectData?.()?.name).toBe('Face-down creature')
    })
  })
})
