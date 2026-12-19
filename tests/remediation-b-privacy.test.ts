import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createGameLog } from '../server/app/game-log.mjs'
import {
  getRedactedFaceDownStackLabel,
  hideFaceDownCardIdentity,
  isFaceDownStackItem,
} from '../server/faces/face-down-identity.mjs'
import { buildJudgeBoardSnapshot } from '../server/judge/board-snapshot.mjs'
import { inspectCardForJudge } from '../server/judge/card-inspector.mjs'
import {
  canViewerSeeLocatedCard,
  canViewerSeeStackItemIdentity,
  findCardInGame,
} from '../server/judge/visibility.mjs'
import { buildBoardstateExport } from '../server/table/boardstate-export.mjs'
import {
  getPendingRulesChoiceForSeat,
  getPublicTurnState,
  getSeatPlayPermissionView,
  serializeSeats,
  serializeTurnStateForSocket,
} from '../server/table-view.mjs'
import { canViewerSeeExileCardIdentity } from '../server/view/visibility-rules.mjs'
import { createCardImageStore } from '../server/decks/card-images.mjs'
import { createTableStore } from '../src/state/table-store.ts'

function makeSeat(id: number, overrides: Record<string, any> = {}) {
  return {
    id,
    ownerSocketId: `socket-${id}`,
    resumeToken: `token-${id}`,
    playerName: `Player ${id}`,
    playerId: `player-${id}`,
    isAi: false,
    isEliminated: false,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    ticketCounters: 0,
    speed: 0,
    hasCityBlessing: false,
    mainDeck: [],
    handCount: 0,
    handCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    sideboard: [],
    sideboardCards: [],
    fetchableBasicLands: [],
    pendingDiscover: null,
    pendingCascade: null,
    pendingMadness: null,
    pendingLandcycling: null,
    pendingInspection: null,
    pendingRulesChoice: null,
    attractionPile: [],
    contraptionPile: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    companionHasBeenCast: false,
    commanderCount: 0,
    partnerCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    battlefieldCards: [],
    phasedOutPermanentGroups: [],
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, any> = {}) {
  return {
    turnNumber: 3,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    stack: [],
    continuousEffects: [],
    playerEffects: [],
    ...overrides,
  }
}

function makeSecretIdentityCard(id: string, extra: Record<string, any> = {}) {
  return {
    id,
    ownerSeatId: 1,
    catalogId: 'cat-uuid-1234-5678',
    name: 'Aurelia, the Warleader',
    printedName: 'Aurelia, the Warleader',
    type_line: 'Legendary Creature — Angel',
    oracle_text: 'Flying, vigilance, haste',
    mana_cost: '{2}{R}{R}{W}{W}',
    cmc: 6,
    power: '3',
    toughness: '4',
    colors: ['R', 'W'],
    color_identity: ['R', 'W'],
    rarity: 'mythic',
    set: 'gtc',
    collector_number: '143',
    layout: 'normal',
    all_parts: [{ id: 'part-1', name: 'Angel Token' }],
    imageUrl: 'https://cards.scryfall.io/normal/aurelia.jpg',
    backImageUrl: 'https://cards.scryfall.io/normal/aurelia-back.jpg',
    backName: 'Aurelia Back',
    card_faces: [{ name: 'Aurelia Front' }],
    plottedTurnNumber: 2,
    stickers: [{ id: 'st-1', kind: 'name', text: 'Eldrazi' }],
    nameStickers: [{ id: 'ns-1', text: 'Eldrazi' }],
    namedCard: 'Black Lotus',
    chosenCardName: 'Time Walk',
    secretChoice: { kind: 'creatureType', value: 'Angel', ownerSeatId: 1, revealed: false },
    x: 25,
    y: 50,
    rotation: 90,
    enteredTurnNumber: 3,
    summoningSick: false,
    attachedToCardId: 'attach-target',
    pairedCardId: 'pair-target',
    damageMarked: 1,
    plusOneCounters: 2,
    counters: { shield: 1 },
    isFlipped: true,
    ...extra,
  }
}

describe('Remediation B — Item 1: Strict allowlist face-down redaction & CR 708.5 controller peek', () => {
  it('strips all card-identity fields across Morph, Disguise, Manifest, Cloak, Foretell, and Hideaway', () => {
    const modes = [
      { kind: 'creature' as const, flag: { isMorphedFaceDown: true }, expectWard: false },
      { kind: 'creature' as const, flag: { isDisguisedFaceDown: true }, expectWard: true },
      { kind: 'creature' as const, flag: { isManifestedFaceDown: true }, expectWard: false },
      { kind: 'creature' as const, flag: { isCloakedFaceDown: true }, expectWard: true },
      { kind: 'card' as const, flag: { isForetoldFaceDown: true, faceDown: true }, expectWard: false },
      { kind: 'card' as const, flag: { isHideawayFaceDown: true, hideawaySourceCardId: 'bridge-1', faceDown: true }, expectWard: false },
    ]

    const forbiddenKeys = [
      'catalogId',
      'rarity',
      'all_parts',
      'color_identity',
      'layout',
      'set',
      'collector_number',
      'plottedTurnNumber',
      'stickers',
      'nameStickers',
      'namedCard',
      'chosenCardName',
      'printedName',
      'oracle_text',
      'mana_cost',
      'cmc',
      'card_faces',
      'backImageUrl',
      'backName',
      'secretChoice',
    ]

    for (const mode of modes) {
      const card = makeSecretIdentityCard(`card-${mode.kind}`, mode.flag)
      const hidden = hideFaceDownCardIdentity(card, mode.kind) as Record<string, any>
      const serialized = JSON.stringify(hidden)

      for (const key of forbiddenKeys) {
        expect(hidden[key], `${key} must be stripped`).toBeUndefined()
      }
      expect(serialized).not.toContain('Aurelia')
      expect(serialized).not.toContain('cat-uuid-1234-5678')
      expect(serialized).not.toContain('Black Lotus')
      expect(serialized).not.toContain('Time Walk')
      expect(serialized).not.toContain('Eldrazi')
      expect(serialized).not.toContain('mythic')

      // Public runtime fields preserved
      expect(hidden.id).toBe(card.id)
      expect(hidden.ownerSeatId).toBe(1)
      expect(hidden.x).toBe(25)
      expect(hidden.y).toBe(50)
      expect(hidden.rotation).toBe(90)
      expect(hidden.isFlipped).toBe(true)
      expect(hidden.enteredTurnNumber).toBe(3)
      expect(hidden.attachedToCardId).toBe('attach-target')
      expect(hidden.pairedCardId).toBe('pair-target')
      expect(hidden.damageMarked).toBe(1)
      expect(hidden.plusOneCounters).toBe(2)
      expect(hidden.counters).toEqual({ shield: 1 })
      expect(hidden.name).toBe('Face-down card')
      expect(hidden.imageUrl).toBe('/card-back.webp')

      if (mode.kind === 'creature') {
        expect(hidden.type_line).toBe('Creature')
        expect(hidden.power).toBe('2')
        expect(hidden.toughness).toBe('2')
        expect(hidden.colors).toEqual([])
        if (mode.expectWard) {
          expect(hidden.keywords).toEqual(['Ward'])
          expect(hidden.keywordValues).toEqual({ Ward: 2 })
        } else {
          expect(hidden.keywords).toEqual([])
        }
      } else {
        expect(hidden.type_line).toBe('Card')
      }
    }
  })

  it('allows controller to peek their own face-down battlefield permanents (CR 708.5) with derived 2/2 Creature characteristics while hiding identity from opponents', () => {
    const cloakedShroud = makeSecretIdentityCard('cloaked-1', {
      isCloakedFaceDown: true,
      keywords: ['Shroud', 'Flying', 'Vigilance'],
      plusOneCounters: 1,
      turnFaceUpCost: '{2}{R}{R}{W}{W}',
    })
    const manifestedInstant = makeSecretIdentityCard('manifest-instant-1', {
      name: 'Lightning Bolt',
      type_line: 'Instant',
      mana_cost: '{R}',
      oracle_text: 'Lightning Bolt deals 3 damage to any target.',
      power: undefined,
      toughness: undefined,
      keywords: ['Hexproof'],
      plusOneCounters: 0,
      imageUrl: 'https://cards.scryfall.io/normal/bolt.jpg',
      isManifestedFaceDown: true,
    })
    const seat1 = makeSeat(1, { battlefieldCards: [cloakedShroud, manifestedInstant] })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState({
      continuousEffects: [
        {
          id: 'eff-anthem',
          controllerSeatId: 1,
          duration: 'untilEndOfTurn',
          layer: 'powerToughnessModify',
          timestamp: 1,
          targetSelector: 'creaturesYouControl',
          operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 },
        },
      ],
    })

    // Controller (seat 1) sees derived face-down 2/2 Creature characteristics + private peek fields
    const controllerView = serializeSeats([seat1, seat2], turnState, 'socket-1')
    const controllerCloaked = controllerView[0].battlefieldCards[0]
    expect(controllerCloaked.faceDownIdentityVisible).toBe(true)
    expect(controllerCloaked.name).toBe('Face-down creature')
    expect(controllerCloaked.type_line).toBe('Creature')
    expect(controllerCloaked.keywords).toEqual(['Ward'])
    expect(controllerCloaked.keywords).not.toContain('Shroud')
    expect(controllerCloaked.keywords).not.toContain('Flying')
    // Base 2/2 + 1 (+1/+1 counter) + 1 (anthem) = 4/4
    expect(controllerCloaked.derivedPower).toBe(4)
    expect(controllerCloaked.derivedToughness).toBe(4)
    expect(controllerCloaked.peekName).toBe('Aurelia, the Warleader')
    expect(controllerCloaked.peekImageUrl).toBe('https://cards.scryfall.io/normal/aurelia.jpg')
    expect(controllerCloaked.peekOracleText).toBe('Flying, vigilance, haste')
    expect(controllerCloaked.peekManaCost).toBe('{2}{R}{R}{W}{W}')
    expect(controllerCloaked.peekTypeLine).toBe('Legendary Creature — Angel')
    expect(controllerCloaked.turnFaceUpCost).toBe('{2}{R}{R}{W}{W}')
    expect(controllerCloaked.catalogId).toBeUndefined()

    // Manifested Instant is a 2/2 Creature (+1/+1 anthem = 3/3), NOT an Instant, and has NO Hexproof
    const controllerManifest = controllerView[0].battlefieldCards[1]
    expect(controllerManifest.faceDownIdentityVisible).toBe(true)
    expect(controllerManifest.name).toBe('Face-down creature')
    expect(controllerManifest.type_line).toBe('Creature')
    expect(controllerManifest.keywords).toEqual([])
    expect(controllerManifest.derivedPower).toBe(3)
    expect(controllerManifest.derivedToughness).toBe(3)
    expect(controllerManifest.peekName).toBe('Lightning Bolt')
    expect(controllerManifest.peekTypeLine).toBe('Instant')
    expect(controllerManifest.peekImageUrl).toBe('https://cards.scryfall.io/normal/bolt.jpg')

    // Opponent (seat 2) sees strict allowlist-redacted card WITH derived P/T & active face-down keywords
    const opponentView = serializeSeats([seat1, seat2], turnState, 'socket-2')
    const opponentCard = opponentView[0].battlefieldCards[0]
    expect(opponentCard.faceDownIdentityVisible).toBeUndefined()
    expect(opponentCard.name).toBe('Face-down card')
    expect(opponentCard.type_line).toBe('Creature')
    expect(opponentCard.derivedPower).toBe(4)
    expect(opponentCard.derivedToughness).toBe(4)
    expect(opponentCard.catalogId).toBeUndefined()
    expect(opponentCard.rarity).toBeUndefined()
    expect(opponentCard.peekName).toBeUndefined()
    expect(opponentCard.peekImageUrl).toBeUndefined()
    expect(opponentCard.keywords).toEqual(['Ward'])
    expect(opponentCard.keywordValues).toEqual({ Ward: 2 })
    expect(JSON.stringify(opponentCard)).not.toContain('Aurelia')
  })

  it('passes turnState to shouldRevealFaceDownCreatureIdentityToSeat for turn-level peek effects', () => {
    const morphed = makeSecretIdentityCard('morph-1', { isMorphedFaceDown: true })
    const seat1 = makeSeat(1, { battlefieldCards: [morphed] })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState({
      playerEffects: [
        { kind: 'lookAtOpponentsFaceDownCreatures', seatId: 2, expires: 'endOfTurn', createdTurnNumber: 3 },
      ],
    })

    const opponentView = serializeSeats([seat1, seat2], turnState, 'socket-2')
    const opponentCard = opponentView[0].battlefieldCards[0]
    expect(opponentCard.faceDownIdentityVisible).toBe(true)
    expect(opponentCard.name).toBe('Face-down creature')
    expect(opponentCard.peekName).toBe('Aurelia, the Warleader')
    expect(opponentCard.type_line).toBe('Creature')
  })

  it('closes hidden-info leaks in pendingChoice previews, guardianAngelActions, stickerSheets, and stack/graveyard secretChoice', () => {
    const faceDownCloaked = makeSecretIdentityCard('cloaked-leak-1', {
      isCloakedFaceDown: true,
      stickers: [{ id: 's-1', kind: 'name', text: 'Eldrazi', sheetName: 'Ancestral Hot Dog Minotaur' }],
    })
    const foretoldExile = {
      id: 'foretold-1',
      ownerSeatId: 1,
      name: 'Doomskar',
      type_line: 'Sorcery',
      imageUrl: 'https://cards.scryfall.io/normal/doomskar.jpg',
      isForetoldFaceDown: true,
      foretoldBySeatId: 1,
      faceDown: true,
    }
    const hideawayExile = {
      id: 'hideaway-1',
      ownerSeatId: 1,
      name: 'Emrakul, the Promised End',
      type_line: 'Legendary Creature — Eldrazi',
      imageUrl: 'https://cards.scryfall.io/normal/emrakul.jpg',
      isHideawayFaceDown: true,
      hideawaySourceCardId: 'bridge-1',
      faceDown: true,
    }
    const bridge = {
      id: 'bridge-1',
      ownerSeatId: 1,
      name: 'Mosswort Bridge',
      type_line: 'Land',
      imageUrl: 'https://cards.scryfall.io/normal/bridge.jpg',
    }
    const graveyardSecret = {
      id: 'gy-secret-1',
      ownerSeatId: 1,
      name: 'Stalking Leonin',
      type_line: 'Creature — Cat',
      secretChoice: { kind: 'player', value: 2, ownerSeatId: 1, revealed: false },
    }
    const seat1 = makeSeat(1, {
      battlefieldCards: [faceDownCloaked, bridge],
      exileCards: [foretoldExile, hideawayExile],
      graveyardCards: [graveyardSecret],
      stickerSheets: ['Ancestral Hot Dog Minotaur'],
    })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState({
      pendingKeywordChoice: {
        id: 'choice-1',
        chooserSeatId: 2,
        decision: {
          type: 'chooseOption',
          options: [
            { value: 'cloaked-leak-1', label: 'Face-down creature' },
            { value: 'foretold-1', label: 'Foretold card' },
            { value: 'hideaway-1', label: 'Hideaway card' },
            { value: 'bridge-1', label: 'Mosswort Bridge' },
          ],
        },
      },
      p63dGuardianAngelActions: [
        {
          id: 'ga-1',
          seatId: 2,
          turnNumber: 3,
          targetCardId: 'cloaked-leak-1',
        },
      ],
      stack: [
        {
          id: 'stack-secret-1',
          kind: 'activatedAbility',
          label: 'Stalking Leonin ability',
          controllerSeatId: 1,
          sourceCardId: 'gy-secret-1',
          cardSnapshot: {
            id: 'gy-secret-1',
            ownerSeatId: 1,
            name: 'Stalking Leonin',
            type_line: 'Creature — Cat',
            secretChoice: { kind: 'player', value: 2, ownerSeatId: 1, revealed: false },
          },
        },
      ],
    })

    // 1. buildCardPreviewLookup / withDecisionCardPreviews: opponent gets NO imageUrl/cardName for face-down/Foretell/Hideaway
    const oppSeats = serializeSeats([seat1, seat2], turnState, 'socket-2')
    const oppChoiceOpts = oppSeats[1].pendingRulesChoice?.decision?.options ?? []
    expect(oppChoiceOpts[0].imageUrl).toBeUndefined()
    expect(oppChoiceOpts[0].cardName).toBeUndefined()
    expect(oppChoiceOpts[1].imageUrl).toBeUndefined()
    expect(oppChoiceOpts[1].cardName).toBeUndefined()
    expect(oppChoiceOpts[2].imageUrl).toBeUndefined()
    expect(oppChoiceOpts[2].cardName).toBeUndefined()
    // Public face-up permanent still gets its preview
    expect(oppChoiceOpts[3].imageUrl).toBe('https://cards.scryfall.io/normal/bridge.jpg')
    expect(oppChoiceOpts[3].cardName).toBe('Mosswort Bridge')
    expect(JSON.stringify(oppSeats[1].pendingRulesChoice)).not.toContain('Aurelia')
    expect(JSON.stringify(oppSeats[1].pendingRulesChoice)).not.toContain('Doomskar')
    expect(JSON.stringify(oppSeats[1].pendingRulesChoice)).not.toContain('Emrakul')

    // 2. stickerSheets: opponent sees 'Face-down creature' instead of raw name for stickered face-down permanent
    const oppStickerSheet = oppSeats[0].stickerSheets?.[0]
    if (oppStickerSheet) {
      const placed = oppStickerSheet.stickers.find((s: any) => s.placedOnCardId === 'cloaked-leak-1')
      if (placed) {
        expect(placed.placedOnCardName).toBe('Face-down creature')
      }
      expect(JSON.stringify(oppStickerSheet)).not.toContain('Aurelia')
    }

    // 3. graveyardCards: unrevealed secretChoice scrubbed for opponent, preserved for owner
    expect(oppSeats[0].graveyardCards[0].secretChoice).toEqual({ kind: 'player', revealed: false })
    const ownerSeats = serializeSeats([seat1, seat2], turnState, 'socket-1')
    expect(ownerSeats[0].graveyardCards[0].secretChoice?.value).toBe(2)

    // 4. guardianAngelActions & stack[*].cardSnapshot.secretChoice: scrubbed for opponent
    const oppTurn = serializeTurnStateForSocket([seat1, seat2], turnState, 'socket-2')
    expect(oppTurn.guardianAngelActions?.[0]?.targetName).toBe('Face-down creature')
    expect(JSON.stringify(oppTurn.guardianAngelActions)).not.toContain('Aurelia')
    expect(oppTurn.stack[0].cardSnapshot.secretChoice).toEqual({ kind: 'player', revealed: false })

    // Owner still sees their own secretChoice on the stack and guardianAngel target name
    const ownerTurn = serializeTurnStateForSocket([seat1, seat2], turnState, 'socket-1')
    expect(ownerTurn.guardianAngelActions?.[0]?.targetName).toBe('Aurelia, the Warleader')
    expect(ownerTurn.stack[0].cardSnapshot.secretChoice?.value).toBe(2)
  })

  it('computes canIgnoreOpponentHexproof across multi-seat tables (not hardcoded to seats 1 & 2)', () => {
    const seats = [makeSeat(1), makeSeat(2), makeSeat(3), makeSeat(4)]
    const turnState = makeTurnState({
      continuousEffects: [
        {
          id: 'eff-hexproof',
          controllerSeatId: 3,
          duration: 'untilEndOfTurn',
          operation: { type: 'ignoreOpponentHexproofForTargeting' },
        },
      ],
    })
    const perm3 = getSeatPlayPermissionView(seats, turnState, seats[2])
    expect(perm3.canIgnoreOpponentHexproof).toBe(true)
    const perm4 = getSeatPlayPermissionView(seats, turnState, seats[3])
    expect(perm4.canIgnoreOpponentHexproof).toBeUndefined()
  })
})

describe('Remediation B — Item 2: Redact face-down disguiseCast spells & abilities everywhere', () => {
  it('detects morphCast, disguiseCast, and face-down cardSnapshot flags via isFaceDownStackItem', () => {
    expect(isFaceDownStackItem({ morphCast: true })).toBe(true)
    expect(isFaceDownStackItem({ disguiseCast: true })).toBe(true)
    expect(isFaceDownStackItem({ cardSnapshot: { isMorphedFaceDown: true } })).toBe(true)
    expect(isFaceDownStackItem({ cardSnapshot: { isDisguisedFaceDown: true } })).toBe(true)
    expect(isFaceDownStackItem({ cardSnapshot: { isManifestedFaceDown: true } })).toBe(true)
    expect(isFaceDownStackItem({ cardSnapshot: { isCloakedFaceDown: true } })).toBe(true)
    expect(isFaceDownStackItem({ cardSnapshot: { isIllusionaryMaskFaceDown: true } })).toBe(true)
    expect(isFaceDownStackItem({ cardSnapshot: { faceDown: true } })).toBe(true)
    expect(isFaceDownStackItem({ kind: 'spell', label: 'Lightning Bolt' })).toBe(false)
    expect(getRedactedFaceDownStackLabel({ disguiseCast: true, kind: 'spell' })).toBe('Face-down creature spell')
    expect(getRedactedFaceDownStackLabel({ kind: 'triggeredAbility', cardSnapshot: { isCloakedFaceDown: true } })).toBe('Face-down creature ability')
  })

  it('redacts disguiseCast stack items in serializeTurnStateForSocket, game-log, judge visibility, and table-store', () => {
    const disguisedCard = makeSecretIdentityCard('disguise-1', { isDisguisedFaceDown: true })
    const stackItem = {
      id: 'stack-disguise-1',
      kind: 'spell',
      label: 'Aurelia, the Warleader',
      controllerSeatId: 1,
      sourceCardId: 'disguise-1',
      disguiseCast: true,
      cardSnapshot: disguisedCard,
    }
    const seat1 = makeSeat(1)
    const seat2 = makeSeat(2)
    const turnState = makeTurnState({ stack: [stackItem] })

    // 1. table-view: opponent sees redacted spell & allowlisted cardSnapshot; controller sees full spell
    const oppTurn = serializeTurnStateForSocket([seat1, seat2], turnState, 'socket-2')
    expect(oppTurn.stack[0].label).toBe('Face-down creature spell')
    expect(oppTurn.stack[0].cardSnapshot.name).toBe('Face-down card')
    expect(oppTurn.stack[0].cardSnapshot.catalogId).toBeUndefined()
    expect(JSON.stringify(oppTurn.stack[0])).not.toContain('Aurelia')

    const ctrlTurn = serializeTurnStateForSocket([seat1, seat2], turnState, 'socket-1')
    expect(ctrlTurn.stack[0].label).toBe('Aurelia, the Warleader')

    // 2. game-log: disguiseCast resolution & fizzle do not leak card name
    const log = createGameLog({
      getIo: () => null,
      getSeats: () => [seat1, seat2],
      getTurnState: () => turnState,
    })
    log.logRulesResolutionEvents({ stackObject: stackItem, events: [] }, { logStackResolution: true })
    log.logRulesResolutionEvents(
      { stackObject: stackItem, events: [{ type: 'all-targets-illegal' }] },
      { logStackResolution: true },
    )
    expect(log.gameLog[0].message).toBe('A face-down creature spell resolved.')
    expect(log.gameLog[1].message).toBe('A face-down creature spell fizzled because it had no legal targets.')
    expect(JSON.stringify(log.gameLog)).not.toContain('Aurelia')

    // 3. Judge visibility: hidden in public mode and to opponent, visible to controller
    expect(canViewerSeeStackItemIdentity([seat1, seat2], turnState, null, stackItem)).toBe(false)
    expect(canViewerSeeStackItemIdentity([seat1, seat2], turnState, 2, stackItem)).toBe(false)
    expect(canViewerSeeStackItemIdentity([seat1, seat2], turnState, 1, stackItem)).toBe(true)

    // 4. Client table-store: marks disguiseCast as hidden zone
    const store = createTableStore()
    store.setSeats([seat1 as any, seat2 as any])
    store.setTurnState(turnState as any)
    expect(store.resolveJudgeFocusForCardId('stack-disguise-1')?.isHiddenZone).toBe(true)
  })

  it('redacts disguiseCast, instructions[*].effectContinuation, and recursive subgameStack in boardstate-export while keeping catalogId', () => {
    const disguisedCard = makeSecretIdentityCard('disguise-1', { isDisguisedFaceDown: true })
    const secretLibraryCard = {
      id: 'lib-secret-1',
      catalogId: 'cat-lib-secret-1',
      name: 'Emrakul, the Aeons Torn',
      type_line: 'Legendary Creature — Eldrazi',
      oracle_text: 'Take an extra turn',
    }
    const parentSecretHandCard = {
      id: 'parent-hand-1',
      catalogId: 'cat-parent-hand-1',
      name: 'Force of Will',
      type_line: 'Instant',
      oracle_text: 'Counter target spell.',
    }
    const seat1 = makeSeat(1, { mainDeck: [secretLibraryCard] })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState({
      stack: [
        {
          id: 'stack-disguise',
          kind: 'spell',
          label: 'Aurelia, the Warleader',
          controllerSeatId: 1,
          sourceCardId: 'disguise-1',
          disguiseCast: true,
          cardSnapshot: disguisedCard,
        },
        {
          id: 'stack-look',
          kind: 'spell',
          label: 'Ponder',
          controllerSeatId: 1,
          instructions: [
            {
              type: 'effectProgram',
              effectContinuation: {
                decision: {
                  type: 'chooseObjects',
                  options: [{ id: 'lib-secret-1', label: 'Emrakul, the Aeons Torn' }],
                  cards: [secretLibraryCard],
                },
                bindings: {
                  looked: [secretLibraryCard],
                  foundCard: secretLibraryCard,
                },
              },
            },
          ],
        },
      ],
      subgameStack: [
        {
          sourceName: 'Shahrazad',
          startingLife: 20,
          parentSeats: [
            makeSeat(1, {
              handCards: [parentSecretHandCard],
              pendingRulesChoice: {
                kind: 'effect-decision',
                options: [{ id: 'parent-hand-1', label: 'Force of Will' }],
              },
            }),
            makeSeat(2),
          ],
          parentTurnState: makeTurnState({
            stack: [
              {
                id: 'parent-stack-1',
                kind: 'spell',
                label: 'Ponder',
                instructions: [
                  {
                    type: 'effectProgram',
                    effectContinuation: {
                      decision: {
                        options: [{ id: 'parent-hand-1', label: 'Force of Will' }],
                      },
                    },
                  },
                ],
              },
            ],
          }),
        },
      ],
    })

    const exported = buildBoardstateExport({ seats: [seat1, seat2], turnState })
    const json = JSON.stringify(exported)

    // Summary & turnState stack disguiseCast redacted, catalogId preserved
    expect(exported.summary.stackItems[0].label).toBe('Face-down creature spell')
    expect(exported.turnState.stack[0].label).toBe('Face-down creature spell')
    expect(exported.turnState.stack[0].cardSnapshot.catalogId).toBe('cat-uuid-1234-5678')
    expect(exported.turnState.stack[0].cardSnapshot.name).toBeUndefined()

    // instructions[*].effectContinuation scrubbed (decision + bindings)
    const lookCont = exported.turnState.stack[1].instructions[0].effectContinuation
    expect(lookCont.decision.options[0].label).toBe('Hidden card')
    expect(lookCont.decision.cards[0].catalogId).toBe('cat-lib-secret-1')
    expect(lookCont.bindings.looked[0].catalogId).toBe('cat-lib-secret-1')
    expect(lookCont.bindings.foundCard.catalogId).toBe('cat-lib-secret-1')

    // Recursive subgameStack scrubbed with parent hiddenIdentity
    expect(json).not.toContain('Aurelia')
    expect(json).not.toContain('Emrakul')
    expect(json).not.toContain('Force of Will')
  })
})

describe('Remediation B — Item 3: Unrevealed secretChoice, supplemental piles & Judge privacy', () => {
  it('redacts unrevealed secretChoice on battlefieldCards and phasedOutCards for opponents', () => {
    const secretCard = {
      id: 'killer-1',
      ownerSeatId: 1,
      name: 'Stalking Leonin',
      type_line: 'Creature — Cat',
      secretChoice: { kind: 'player', value: 2, ownerSeatId: 1, revealed: false },
    }
    const phasedSecretCard = {
      id: 'killer-phased',
      ownerSeatId: 1,
      name: 'Stalking Leonin',
      type_line: 'Creature — Cat',
      secretChoice: { kind: 'player', value: 2, ownerSeatId: 1, revealed: false },
    }
    const seat1 = makeSeat(1, {
      battlefieldCards: [secretCard],
      phasedOutPermanentGroups: [
        { id: 'pg-1', cards: [{ controllerSeatId: 1, card: phasedSecretCard }] },
      ],
    })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState()

    // Owner sees their own unrevealed secret choice
    const ownerView = serializeSeats([seat1, seat2], turnState, 'socket-1')
    expect(ownerView[0].battlefieldCards[0].secretChoice?.value).toBe(2)
    expect(ownerView[0].phasedOutCards[0].secretChoice?.value).toBe(2)

    // Opponent sees redacted secretChoice without value
    const oppView = serializeSeats([seat1, seat2], turnState, 'socket-2')
    expect(oppView[0].battlefieldCards[0].secretChoice).toEqual({ kind: 'player', revealed: false })
    expect(oppView[0].phasedOutCards[0].secretChoice).toEqual({ kind: 'player', revealed: false })
  })

  it('does not broadcast ordered attractionPile or contraptionPile contents, exposing counts only', () => {
    const seat1 = makeSeat(1, {
      attractionPile: [
        { id: 'attr-1', name: 'Ferris Wheel', type_line: 'Artifact — Attraction' },
        { id: 'attr-2', name: 'Hall of Mirrors', type_line: 'Artifact — Attraction' },
      ],
      contraptionPile: [
        { id: 'cont-1', name: 'Auto-Key', type_line: 'Artifact — Contraption' },
      ],
    })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState()

    for (const sock of ['socket-1', 'socket-2', null]) {
      const view = serializeSeats([seat1, seat2], turnState, sock)
      expect(view[0].attractionPile).toEqual([])
      expect(view[0].attractionPileCount).toBe(2)
      expect(view[0].contraptionPile).toEqual([])
      expect(view[0].contraptionPileCount).toBe(1)
      const json = JSON.stringify(view)
      expect(json).not.toContain('Ferris Wheel')
      expect(json).not.toContain('Hall of Mirrors')
      expect(json).not.toContain('Auto-Key')
    }
  })

  it('gates Judge findLinkedCards, stack-target labels, and unifies hidden-hand vs not-found errors', () => {
    const faceDown = makeSecretIdentityCard('fd-1', { isMorphedFaceDown: true })
    const aura = {
      id: 'aura-1',
      ownerSeatId: 2,
      name: 'Pacifism',
      type_line: 'Enchantment — Aura',
      attachedToCardId: 'fd-1',
    }
    const soulbond = {
      id: 'sb-1',
      ownerSeatId: 1,
      name: 'Silverblade Paladin',
      type_line: 'Creature — Human Knight',
      pairedCardId: 'fd-1',
    }
    const disguisedStack = {
      id: 'stack-disguise',
      kind: 'spell',
      label: 'Aurelia, the Warleader',
      controllerSeatId: 1,
      sourceCardId: 'disguise-src',
      disguiseCast: true,
      cardSnapshot: makeSecretIdentityCard('disguise-src', { isDisguisedFaceDown: true }),
    }
    const counterspellStack = {
      id: 'stack-counter',
      kind: 'spell',
      label: 'Counterspell',
      controllerSeatId: 2,
      sourceCardId: 'cs-src',
      targets: [
        { stackObjectId: 'stack-disguise' },
        { cardId: 'fd-1' },
      ],
    }

    const seat1 = makeSeat(1, {
      battlefieldCards: [faceDown, soulbond],
      handCards: [{ id: 'p1-hand-secret', name: 'Black Lotus', type_line: 'Artifact' }],
      sideboardCards: [{ id: 'p1-sb-secret', name: 'Rest in Peace', type_line: 'Enchantment' }],
    })
    const seat2 = makeSeat(2, {
      battlefieldCards: [aura],
    })
    const turnState = makeTurnState({
      stack: [disguisedStack, counterspellStack],
    })

    // 1. Judge card-inspector findLinkedCards: Public mode & opponent cannot see linked face-down name
    const auraPub = inspectCardForJudge({ seats: [seat1, seat2], turnState, viewerSeatId: null, cardId: 'aura-1' })
    expect(auraPub.linkedCards?.[0]?.name).toBe('Face-down permanent')
    expect(auraPub.linkedCards?.[0]?.hidden).toBe(true)
    expect(JSON.stringify(auraPub)).not.toContain('Aurelia')

    const soulbondOpp = inspectCardForJudge({ seats: [seat1, seat2], turnState, viewerSeatId: 2, cardId: 'sb-1' })
    expect(soulbondOpp.linkedCards?.[0]?.name).toBe('Face-down permanent')
    expect(JSON.stringify(soulbondOpp)).not.toContain('Aurelia')

    // Controller in Private mode CAN see their own face-down linked permanent
    const auraCtrl = inspectCardForJudge({ seats: [seat1, seat2], turnState, viewerSeatId: 1, cardId: 'aura-1' })
    expect(auraCtrl.linkedCards?.[0]?.name).toBe('Aurelia, the Warleader')

    // 2. Judge board-snapshot: stack targets pointing at disguiseCast spell or face-down creature leak 0 names
    const pubSnap = buildJudgeBoardSnapshot({ seats: [seat1, seat2], turnState, viewerSeatId: null })
    expect(pubSnap.stack[0].label).toBe('Face-down creature spell')
    expect(pubSnap.stack[1].targets).toEqual([
      { stackObjectId: 'stack-disguise', label: 'Face-down creature spell' },
      { cardId: 'fd-1' },
    ])
    expect(JSON.stringify(pubSnap)).not.toContain('Aurelia')

    const oppSnap = buildJudgeBoardSnapshot({ seats: [seat1, seat2], turnState, viewerSeatId: 2 })
    expect(oppSnap.stack[1].targets).toEqual([
      { stackObjectId: 'stack-disguise', label: 'Face-down creature spell' },
      { cardId: 'fd-1' },
    ])
    expect(JSON.stringify(oppSnap)).not.toContain('Aurelia')

    // 3. Unified hidden-hand vs sideboard vs not-found error strings (no existence oracle)
    const notFoundVis = canViewerSeeLocatedCard([seat1, seat2], turnState, 2, null)
    const oppHandVis = canViewerSeeLocatedCard([seat1, seat2], turnState, 2, findCardInGame([seat1, seat2], turnState, 'p1-hand-secret'))
    const pubHandVis = canViewerSeeLocatedCard([seat1, seat2], turnState, null, findCardInGame([seat1, seat2], turnState, 'p1-hand-secret'))
    const oppSbVis = canViewerSeeLocatedCard([seat1, seat2], turnState, 2, findCardInGame([seat1, seat2], turnState, 'p1-sb-secret'))
    expect(oppHandVis).toEqual(notFoundVis)
    expect(pubHandVis).toEqual(notFoundVis)
    expect(oppSbVis).toEqual(notFoundVis)

    const notFoundInspect = inspectCardForJudge({ seats: [seat1, seat2], turnState, viewerSeatId: 2, cardId: 'does-not-exist' })
    const oppHandInspect = inspectCardForJudge({ seats: [seat1, seat2], turnState, viewerSeatId: 2, cardId: 'p1-hand-secret' })
    const oppSbInspect = inspectCardForJudge({ seats: [seat1, seat2], turnState, viewerSeatId: 2, cardId: 'p1-sb-secret' })
    expect(oppHandInspect).toEqual(notFoundInspect)
    expect(oppSbInspect).toEqual(notFoundInspect)
  })

  it('redacts exiledFaceDown cards under CR 406.3 (even from owner unless granted look permission) and unifies table-view visibility', () => {
    const exiledFaceDownNoPermission = makeSecretIdentityCard('ex-fd-no-perm', {
      name: 'Secret Counterspell',
      isFlipped: false,
      exiledFaceDown: true,
    })
    const exiledFaceDownWithViewer = makeSecretIdentityCard('ex-fd-viewer', {
      name: 'Bomat Treasure',
      isFlipped: false,
      exiledFaceDown: true,
      exileViewerSeatId: 2,
    })
    const seat1 = makeSeat(1, { exileCards: [exiledFaceDownNoPermission, exiledFaceDownWithViewer] })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState()

    // CR 406.3: even owner (seat 1) cannot see exiledFaceDown without permission
    expect(canViewerSeeExileCardIdentity([seat1, seat2], turnState, 1, exiledFaceDownNoPermission)).toBe(false)
    expect(canViewerSeeExileCardIdentity([seat1, seat2], turnState, 2, exiledFaceDownNoPermission)).toBe(false)
    expect(canViewerSeeExileCardIdentity([seat1, seat2], turnState, null, exiledFaceDownNoPermission)).toBe(false)

    // Seat 2 granted exileViewerSeatId CAN see exiledFaceDownWithViewer; owner (seat 1) still cannot
    expect(canViewerSeeExileCardIdentity([seat1, seat2], turnState, 2, exiledFaceDownWithViewer)).toBe(true)
    expect(canViewerSeeExileCardIdentity([seat1, seat2], turnState, 1, exiledFaceDownWithViewer)).toBe(false)

    const ownerView = serializeSeats([seat1, seat2], turnState, 'socket-1')
    expect(ownerView[0].exileCards[0].name).toBe('Face-down card')
    expect(ownerView[0].exileCards[1].name).toBe('Face-down card')
    expect(JSON.stringify(ownerView)).not.toContain('Secret Counterspell')
    expect(JSON.stringify(ownerView)).not.toContain('Bomat Treasure')

    const oppView = serializeSeats([seat1, seat2], turnState, 'socket-2')
    expect(oppView[0].exileCards[0].name).toBe('Face-down card')
    expect(oppView[0].exileCards[1].name).toBe('Bomat Treasure')
    expect(JSON.stringify(oppView)).not.toContain('Secret Counterspell')
  })

  it('populates real imageUrl for decision.type === "look" on face-down battlefield/exile cards while keeping chooseObjects gated', () => {
    const oppMorphed = makeSecretIdentityCard('opp-morph-1', {
      ownerSeatId: 1,
      name: 'Willbender',
      imageUrl: 'https://cards.scryfall.io/normal/front/w/i/willbender.jpg',
      isMorphedFaceDown: true,
    })
    const oppExiledFaceDown = makeSecretIdentityCard('opp-exile-fd-1', {
      ownerSeatId: 1,
      name: 'Atris Secret',
      imageUrl: 'https://cards.scryfall.io/normal/front/a/t/atris.jpg',
      isFlipped: false,
      exiledFaceDown: true,
    })
    const seat1 = makeSeat(1, { battlefieldCards: [oppMorphed], exileCards: [oppExiledFaceDown] })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState()

    // `look` decision explicitly reveals cards to chooserSeatId (Aven Soulgazer / Atris)
    const lookChoice = {
      id: 'look-1',
      chooserSeatId: 2,
      decision: {
        type: 'look',
        cards: [
          { id: 'opp-morph-1', name: 'Willbender' },
          { id: 'opp-exile-fd-1', name: 'Atris Secret' },
        ],
      },
    }
    const projectedLook = getPendingRulesChoiceForSeat(seat2, lookChoice, () => true, [seat1, seat2], turnState)
    expect(projectedLook.decision.cards[0].imageUrl).toBe('https://cards.scryfall.io/normal/front/w/i/willbender.jpg')
    expect(projectedLook.decision.cards[1].imageUrl).toBe('https://cards.scryfall.io/normal/front/a/t/atris.jpg')

    // `chooseObjects` remains gated on canViewerSee*
    const chooseChoice = {
      id: 'choose-1',
      chooserSeatId: 2,
      decision: {
        type: 'chooseObjects',
        options: [
          { id: 'opp-morph-1', label: 'Face-down creature' },
          { id: 'opp-exile-fd-1', label: 'Face-down card' },
        ],
      },
    }
    const projectedChoose = getPendingRulesChoiceForSeat(seat2, chooseChoice, () => true, [seat1, seat2], turnState)
    expect(projectedChoose.decision.options[0].imageUrl).toBeUndefined()
    expect(projectedChoose.decision.options[1].imageUrl).toBeUndefined()
  })

  it('rewrites peekImageUrl to local /api/card-images/ URL via withLocalImages', () => {
    const imagesDir = mkdtempSync(join(tmpdir(), 'mtg-peek-img-'))
    try {
      const uuid = '000225fc-9bc3-4eb3-905e-02c19c873b0b'
      mkdirSync(join(imagesDir, 'front', '0', '0'), { recursive: true })
      writeFileSync(join(imagesDir, 'front', '0', '0', `${uuid}.webp`), Buffer.from('RIFF\x00\x00\x00\x00WEBP'))
      const store = createCardImageStore(imagesDir)
      const input = {
        id: 'fd-1',
        imageUrl: '/card-back.webp',
        peekImageUrl: `https://cards.scryfall.io/normal/front/0/0/${uuid}.jpg?1783913949`,
      }
      const rewritten = store.resolveCardImagesInValue(input)
      expect(rewritten.peekImageUrl).toBe(`/api/card-images/front/0/0/${uuid}.webp?v=1783913949`)
      expect(rewritten.imageUrl).toBe('/card-back.webp')
    } finally {
      rmSync(imagesDir, { recursive: true, force: true })
    }
  })

  it('dynamically refreshes canDeclineMustCast on castOffer projection when board/mana state changes', () => {
    const optSpell = {
      id: 'opt-1',
      ownerSeatId: 1,
      name: 'Opt',
      type_line: 'Instant',
      mana_cost: '{U}',
      rulesSpell: { speed: 'instant', manaCost: { blue: 1 } },
    }
    const seat1 = makeSeat(1, {
      handCards: [optSpell],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState()

    const pendingChoice = {
      id: 'cast-offer-1',
      chooserSeatId: 1,
      decision: {
        type: 'castOffer',
        chooserSeatId: 1,
        mustCast: true,
        canDeclineMustCast: false,
        options: [{ id: 'opt-1', seatId: 1, zone: 'hand', spellCard: optSpell }],
      },
    }

    // No blue mana available -> canDeclineMustCast dynamically flips to true
    const projectedNoMana = getPendingRulesChoiceForSeat(seat1, pendingChoice, () => true, [seat1, seat2], turnState)
    expect(projectedNoMana.decision.canDeclineMustCast).toBe(true)

    // Add {U} to pool -> canDeclineMustCast dynamically flips to false
    seat1.manaCounters.blue = 1
    const projectedWithMana = getPendingRulesChoiceForSeat(seat1, pendingChoice, () => true, [seat1, seat2], turnState)
    expect(projectedWithMana.decision.canDeclineMustCast).toBe(false)
  })

  it('uses getCamouflagePendingDefenderSeatIds in getPublicTurnState to exclude already-submitted defenders', () => {
    const turnState = makeTurnState({
      step: 'declareBlockers',
      camouflageActiveThisTurn: true,
      camouflageSubmittedDefenderSeatIds: [2],
      attackers: [
        { cardId: 'atk-1', defenderSeatId: 2 },
        { cardId: 'atk-2', defenderSeatId: 3 },
      ],
    })
    const pub = getPublicTurnState(turnState, 1, [])
    expect(pub.camouflageActiveThisTurn).toBe(true)
    expect(pub.camouflagePendingDefenderSeatIds).toEqual([3])
  })
})
