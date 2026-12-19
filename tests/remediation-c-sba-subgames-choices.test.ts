import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { performStateBasedActions } from '../server/rules-state/sba.mjs'
import { createRulesRuntimeState } from '../server/rules-state/turn-tracking.mjs'
import { resolveTopOfStack, resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { beginSubgame, finishSubgame } from '../server/engine/subgames.mjs'

let CARDS: Map<string, any>

beforeAll(async () => {
  CARDS = await loadCommanderCardMap([
    'Narci, Fable Singer',
    'History of Benalia',
    'Rest in Peace',
    'Concordant Crossroads',
    'Bazaar of Wonders',
    'Neverwinter Hydra',
  ])
})

function cardCopy(name: string, id: string, ownerSeatId: number, overrides: Record<string, unknown> = {}) {
  const base = CARDS.get(name)
  if (!base) throw new Error(`Missing card in local catalog: ${name}`)
  return {
    ...structuredClone(base),
    id,
    ownerSeatId,
    controllerSeatId: ownerSeatId,
    ...overrides,
  }
}

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    playerName: `Player ${id}`,
    resumeToken: `token-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    experienceCounters: 0,
    radCounters: 0,
    ticketCounters: 0,
    speed: 0,
    hasCityBlessing: false,
    stickerSheets: [] as string[],
    attractionPile: [] as any[],
    junkyardCards: [] as any[],
    contraptionPile: [] as any[],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    commanderDamage: {},
    mainDeck: Array.from({ length: 12 }, (_, i) => ({
      id: `p${id}-deck-${i + 1}`,
      name: `Forest ${i + 1}`,
      type_line: 'Basic Land — Forest',
      ownerSeatId: id,
    })),
    deckCount: 12,
    sideboard: [] as any[],
    sideboardCards: [] as any[],
    handCards: [] as any[],
    handCount: 0,
    battlefieldCards: [] as any[],
    battlefieldCount: 0,
    graveyardCards: [] as any[],
    graveyardCount: 0,
    exileCards: [] as any[],
    exileCount: 0,
    phasedOutPermanentGroups: [] as any[],
    commanderCard: null,
    partnerCommanderCard: null,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, unknown> = {}): any {
  return {
    ...createRulesRuntimeState(),
    turnNumber: 1,
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    step: 'precombatMain',
    attackers: [],
    blockers: [],
    delayedTriggers: [],
    ...overrides,
  }
}

describe('Remediation C — Saga/World SBAs, chooseObjects, Subgames & rules-resolution', () => {
  describe('Item 4: Saga final chapter event emitted exactly once (Narci, Fable Singer)', () => {
    it('emits saga-final-chapter-resolved once and triggers Narci, Fable Singer only once', () => {
      const seat1 = makeSeat(1, {
        battlefieldCards: [
          cardCopy('Narci, Fable Singer', 'narci-1', 1),
          cardCopy('History of Benalia', 'saga-1', 1, { loreCounters: 3 }),
        ],
        battlefieldCount: 2,
      })
      const seat2 = makeSeat(2)
      const seats = [seat1, seat2]
      const turnState = makeTurnState({
        stack: [
          {
            id: 'chapter-3-stack',
            kind: 'triggeredAbility',
            controllerSeatId: 1,
            ownerSeatId: 1,
            sourceCardId: 'saga-1',
            cardSnapshot: seat1.battlefieldCards[1],
            label: 'History of Benalia chapter 3',
            instructions: [
              {
                type: 'effectProgram',
                label: 'Chapter 3 no-op',
                program: [],
              },
            ],
          },
        ],
      })

      const triggers = getBattlefieldTriggeredAbilities(seats, [], turnState)
      const res = resolveTopOfStack(seats, turnState, triggers)
      expect(res.ok, res.error).toBe(true)

      const finalChapterEvents = (res.events ?? []).filter((e: any) => e.type === 'saga-final-chapter-resolved')
      expect(finalChapterEvents).toHaveLength(1)
      expect(finalChapterEvents[0].manaValue).toBe(3)

      // Narci's sagaFinalChapterResolves trigger should be queued exactly ONCE
      const narciTriggers = (turnState.stack ?? []).filter(
        (item: any) => item.kind === 'triggeredAbility'
          && item.sourceCardId === 'narci-1'
          && (/loses X life/i.test(item.label ?? '')
            || (item.instructions ?? []).some((inst: any) => /loses X life/i.test(inst.label ?? ''))),
      )
      expect(narciTriggers).toHaveLength(1)

      // Resolving Narci's single drain trigger drains 3 life (not 6)
      const lifeBefore1 = seat1.lifeTotal
      const lifeBefore2 = seat2.lifeTotal
      while (turnState.stack.length > 0) {
        const nextRes = resolveTopOfStack(seats, turnState, triggers)
        expect(nextRes.ok, nextRes.error).toBe(true)
      }
      expect(seat2.lifeTotal).toBe(lifeBefore2 - 3)
      expect(seat1.lifeTotal).toBe(lifeBefore1 + 3)
    })

    it('emits saga-final-chapter-resolved exactly once when a final chapter pauses for a choice', () => {
      const seat1 = makeSeat(1, {
        battlefieldCards: [
          cardCopy('Narci, Fable Singer', 'narci-2', 1),
          cardCopy('History of Benalia', 'saga-2', 1, { loreCounters: 3 }),
        ],
        battlefieldCount: 2,
      })
      const seat2 = makeSeat(2)
      const seats = [seat1, seat2]
      const turnState = makeTurnState({
        stack: [
          {
            id: 'chapter-3-choice',
            kind: 'triggeredAbility',
            controllerSeatId: 1,
            ownerSeatId: 1,
            sourceCardId: 'saga-2',
            cardSnapshot: seat1.battlefieldCards[1],
            label: 'History of Benalia chapter 3',
            instructions: [
              {
                type: 'effectProgram',
                label: 'May gain 1 life.',
                program: [
                  {
                    do: 'may',
                    chooser: 'you',
                    prompt: 'Gain 1 life?',
                    then: [{ op: 'gainLife', players: 'you', amount: 1 }],
                  },
                ],
              },
            ],
          },
        ],
      })

      const triggers = getBattlefieldTriggeredAbilities(seats, [], turnState)
      const paused = resolveTopOfStack(seats, turnState, triggers)
      expect(paused.ok).toBe(true)
      expect(paused.pendingKeywordChoice).toBe(true)

      const resumed = resolvePendingKeywordChoice(seats, turnState, 1, { value: 'yes' }, triggers)
      expect(resumed.ok, resumed.error).toBe(true)

      const finalChapterEvents = (resumed.events ?? []).filter((e: any) => e.type === 'saga-final-chapter-resolved')
      expect(finalChapterEvents).toHaveLength(1)
      expect(finalChapterEvents[0].manaValue).toBe(3)

      const narciTriggers = (turnState.stack ?? []).filter(
        (item: any) => item.kind === 'triggeredAbility'
          && item.sourceCardId === 'narci-2'
          && (/loses X life/i.test(item.label ?? '')
            || (item.instructions ?? []).some((inst: any) => /loses X life/i.test(inst.label ?? ''))),
      )
      expect(narciTriggers).toHaveLength(1)
    })
  })

  describe('Item 4: World-rule SBA (CR 704.5k)', () => {
    it('uses derived World supertype, routes through movePermanentFromBattlefield, respects Rest in Peace, and does not run twice', () => {
      const seat1 = makeSeat(1, {
        battlefieldCards: [
          cardCopy('Concordant Crossroads', 'world-1', 1),
          cardCopy('Rest in Peace', 'rip-1', 1),
        ],
        battlefieldCount: 2,
      })
      const seat2 = makeSeat(2)
      const seats = [seat1, seat2]
      const turnState = makeTurnState()

      // First SBA check assigns worldSince to world-1
      performStateBasedActions(seats, turnState)
      expect(seat1.battlefieldCards.some((c: any) => c.id === 'world-1')).toBe(true)

      // Add a non-World enchantment that has a continuous effect giving it the World supertype (derived typeLine)
      const derivedWorld = {
        id: 'clone-world',
        name: 'Copy Enchantment',
        type_line: 'Enchantment',
        ownerSeatId: 2,
        controllerSeatId: 2,
      }
      seat2.battlefieldCards.push(derivedWorld)
      seat2.battlefieldCount = 1
      turnState.continuousEffects.push({
        id: 'make-world',
        targetCardId: 'clone-world',
        layer: 'type',
        duration: 'permanent',
        timestamp: 2,
        operation: { type: 'setTypeLine', typeLine: 'World Enchantment' },
      })

      const sbaRes = performStateBasedActions(seats, turnState)
      // Older world-1 is removed; newer derived World stays
      expect(seat1.battlefieldCards.some((c: any) => c.id === 'world-1')).toBe(false)
      expect(seat2.battlefieldCards.some((c: any) => c.id === 'clone-world')).toBe(true)
      // Rest in Peace replaced graveyard with exile (only possible via movePermanentFromBattlefield)
      expect(seat1.exileCards.some((c: any) => c.id === 'world-1')).toBe(true)
      expect(seat1.graveyardCards.some((c: any) => c.id === 'world-1')).toBe(false)
      // No duplicate 'permanent-left' world-rule event from the removed second block
      expect(sbaRes.events.filter((e: any) => e.cardId === 'world-1')).toHaveLength(1)
      expect(sbaRes.events.some((e: any) => e.type === 'permanent-left' && e.reason === 'world-rule')).toBe(false)
    })

    it('emits permanent-left-battlefield without Rest in Peace and ignores face-down World permanents', () => {
      const seat1 = makeSeat(1, {
        battlefieldCards: [
          {
            id: 'world-face-up',
            name: 'Concordant Crossroads',
            type_line: 'World Enchantment',
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
          {
            id: 'world-face-down',
            name: 'Bazaar of Wonders',
            type_line: 'World Enchantment',
            isManifestedFaceDown: true,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
        ],
        battlefieldCount: 2,
      })
      const seat2 = makeSeat(2)
      const seats = [seat1, seat2]
      const turnState = makeTurnState()

      // Face-down World permanent is NOT a World permanent -> both survive
      performStateBasedActions(seats, turnState)
      expect(seat1.battlefieldCards.some((c: any) => c.id === 'world-face-up')).toBe(true)
      expect(seat1.battlefieldCards.some((c: any) => c.id === 'world-face-down')).toBe(true)

      // Now add a second face-up World permanent -> older goes to graveyard with permanent-left-battlefield
      seat2.battlefieldCards.push({
        id: 'world-new',
        name: 'The Abyss',
        type_line: 'World Enchantment',
        ownerSeatId: 2,
        controllerSeatId: 2,
      })
      seat2.battlefieldCount = 1
      const sbaRes = performStateBasedActions(seats, turnState)
      expect(seat1.battlefieldCards.some((c: any) => c.id === 'world-face-up')).toBe(false)
      expect(seat1.graveyardCards.some((c: any) => c.id === 'world-face-up')).toBe(true)
      const leaveEvents = sbaRes.events.filter((e: any) => e.cardId === 'world-face-up')
      expect(leaveEvents).toHaveLength(1)
      expect(leaveEvents[0].type).toBe('permanent-left-battlefield')
    })
  })

  describe('Item 2: Start your engines! and Ascend use derived active face-up characteristics', () => {
    it('does not trigger Start your engines! for face-down, phased-out, or ability-removed permanents', () => {
      const seat1 = makeSeat(1, {
        battlefieldCards: [
          {
            id: 'sye-facedown',
            name: 'Avishkar Raceway',
            type_line: 'Land',
            keywords: ['Start your engines!'],
            isManifestedFaceDown: true,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
          {
            id: 'sye-phased',
            name: 'Amonkhet Raceway',
            type_line: 'Land',
            keywords: ['Start your engines!'],
            isPhasedOut: true,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
          {
            id: 'sye-lost',
            name: 'Muraganda Raceway',
            type_line: 'Creature — Construct',
            power: '2',
            toughness: '2',
            keywords: ['Start your engines!'],
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
        ],
        battlefieldCount: 3,
      })
      const seat2 = makeSeat(2)
      const seats = [seat1, seat2]
      const turnState = makeTurnState({
        continuousEffects: [
          {
            id: 'humility-like',
            targetCardId: 'sye-lost',
            layer: 'ability',
            duration: 'permanent',
            timestamp: 1,
            operation: { type: 'removeAllAbilities' },
          },
        ],
      })

      performStateBasedActions(seats, turnState)
      expect(seat1.speed).toBe(0)

      // Removing the ability-loss effect makes the face-up permanent active -> speed becomes 1
      turnState.continuousEffects = []
      performStateBasedActions(seats, turnState)
      expect(seat1.speed).toBe(1)
    })

    it('does not trigger Ascend for face-down, phased-out, or ability-removed permanents', () => {
      const filler = Array.from({ length: 9 }, (_, i) => ({
        id: `land-${i}`,
        name: 'Plains',
        type_line: 'Basic Land — Plains',
        ownerSeatId: 1,
        controllerSeatId: 1,
      }))
      const ascendCard = {
        id: 'ascend-1',
        name: 'Skymarcher Aspirant',
        type_line: 'Creature — Vampire Soldier',
        power: '2',
        toughness: '1',
        keywords: ['Ascend'],
        isManifestedFaceDown: true,
        ownerSeatId: 1,
        controllerSeatId: 1,
      }
      const seat1 = makeSeat(1, {
        battlefieldCards: [...filler, ascendCard],
        battlefieldCount: 10,
      })
      const seat2 = makeSeat(2)
      const seats = [seat1, seat2]
      const turnState = makeTurnState()

      // Face-down -> no City's Blessing
      performStateBasedActions(seats, turnState)
      expect(seat1.hasCityBlessing).toBe(false)

      // Turn face-up but phased-out -> still no City's Blessing (and doesn't count toward 10 permanents)
      delete (ascendCard as any).isManifestedFaceDown
      ;(ascendCard as any).isPhasedOut = true
      performStateBasedActions(seats, turnState)
      expect(seat1.hasCityBlessing).toBe(false)

      // Phase back in, but remove all abilities -> still no City's Blessing
      delete (ascendCard as any).isPhasedOut
      turnState.continuousEffects.push({
        id: 'remove-ascend',
        targetCardId: 'ascend-1',
        layer: 'ability',
        duration: 'permanent',
        timestamp: 1,
        operation: { type: 'removeAllAbilities' },
      })
      performStateBasedActions(seats, turnState)
      expect(seat1.hasCityBlessing).toBe(false)

      // Remove ability-loss -> now gains City's Blessing
      turnState.continuousEffects = []
      const res = performStateBasedActions(seats, turnState)
      expect(seat1.hasCityBlessing).toBe(true)
      expect(res.events.some((e: any) => e.type === 'city-blessing-gained' && e.seatId === 1)).toBe(true)
    })
  })

  describe('Item 5: chooseObjects uses currentManaValue and revalidates client answers', () => {
    it('computes option.manaValue using currentManaValue (face-down permanent has MV 0) and rejects invalid answers', () => {
      const seat1 = makeSeat(1, {
        battlefieldCards: [
          {
            id: 'fd-big',
            name: 'Colossal Dreadmaw',
            type_line: 'Creature — Dinosaur',
            cmc: 6,
            isManifestedFaceDown: true,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
          {
            id: 'zero-mv',
            name: 'Ornithopter',
            type_line: 'Artifact Creature — Thopter',
            cmc: 0,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
          {
            id: 'two-mv',
            name: 'Grizzly Bears',
            type_line: 'Creature — Bear',
            cmc: 2,
            ownerSeatId: 1,
            controllerSeatId: 1,
          },
        ],
        battlefieldCount: 3,
      })
      const seat2 = makeSeat(2, {
        battlefieldCards: [
          {
            id: 'opp-two-mv',
            name: 'Runeclaw Bear',
            type_line: 'Creature — Bear',
            cmc: 2,
            ownerSeatId: 2,
            controllerSeatId: 2,
          },
        ],
        battlefieldCount: 1,
      })
      const seats = [seat1, seat2]
      const turnState = makeTurnState()
      const ctx = {
        seats,
        turnState,
        stackObject: { controllerSeatId: 1, ownerSeatId: 1, sourceCardId: 'src' },
        events: [],
      }

      // 1. differentManaValues: face-down Dreadmaw has currentManaValue === 0, same as Ornithopter (MV 0)
      const diffMvProgram = [
        {
          do: 'chooseObjects',
          chooser: 'you',
          from: { types: ['Creature'] },
          min: 2,
          max: 3,
          differentManaValues: true,
          bind: 'picked',
          prompt: 'Choose creatures with different mana values.',
        },
      ]
      const c1 = createContinuation(diffMvProgram)
      const w1 = runContinuation(ctx, c1)
      expect(w1.status).toBe('waiting')
      const fdOption = (w1 as any).decision.options.find((o: any) => o.id === 'fd-big')
      expect(fdOption.manaValue).toBe(0)

      // Submitting both fd-big (MV 0) and zero-mv (MV 0) must be REJECTED
      c1.answer = { type: 'chooseObjects', cardIds: ['fd-big', 'zero-mv'] }
      const badDiffMv = runContinuation(ctx, c1)
      expect(badDiffMv.status).toBe('error')

      // Submitting fewer than min (1 < 2) must be REJECTED
      const cMin = createContinuation(diffMvProgram)
      runContinuation(ctx, cMin)
      cMin.answer = { type: 'chooseObjects', cardIds: ['fd-big'] }
      const badMin = runContinuation(ctx, cMin)
      expect(badMin.status).toBe('error')

      // Submitting fd-big (MV 0) + two-mv (MV 2) succeeds
      const cGoodMv = createContinuation(diffMvProgram)
      runContinuation(ctx, cGoodMv)
      cGoodMv.answer = { type: 'chooseObjects', cardIds: ['fd-big', 'two-mv'] }
      const goodMv = runContinuation(ctx, cGoodMv)
      expect(goodMv.status).toBe('done')
      expect(cGoodMv.bindings.picked).toHaveLength(2)

      // 2. distinctSeats: submitting two creatures from seat 1 must be REJECTED
      const distinctProgram = [
        {
          do: 'chooseObjects',
          chooser: 'you',
          from: { types: ['Creature'] },
          min: 1,
          max: 2,
          distinctSeats: true,
          bind: 'picked',
          prompt: 'Choose up to one creature per player.',
        },
      ]
      const cDistinct = createContinuation(distinctProgram)
      runContinuation(ctx, cDistinct)
      cDistinct.answer = { type: 'chooseObjects', cardIds: ['zero-mv', 'two-mv'] }
      const badDistinct = runContinuation(ctx, cDistinct)
      expect(badDistinct.status).toBe('error')

      // 3. sameSeat: submitting one creature from seat 1 and one from seat 2 must be REJECTED
      const sameSeatProgram = [
        {
          do: 'chooseObjects',
          chooser: 'you',
          from: { types: ['Creature'] },
          min: 1,
          max: 2,
          sameSeat: true,
          bind: 'picked',
          prompt: 'Choose creatures controlled by the same player.',
        },
      ]
      const cSame = createContinuation(sameSeatProgram)
      runContinuation(ctx, cSame)
      cSame.answer = { type: 'chooseObjects', cardIds: ['two-mv', 'opp-two-mv'] }
      const badSame = runContinuation(ctx, cSame)
      expect(badSame.status).toBe('error')
    })
  })

  describe('Item 5: Subgame isolation, Symbol cleanup, and cleanForLibrary', () => {
    it('initializes subgame turnState from createRulesRuntimeState(), clears Symbol keys on exit, and cleans cards in cleanForLibrary', () => {
      const seat1 = makeSeat(1)
      const seat2 = makeSeat(2)
      const seats = [seat1, seat2]
      const parentSym = Symbol('parentTransientCache')
      const subgameSym = Symbol('subgameTransientCache')
      const turnState: any = makeTurnState({
        epicLockedSeatIds: [1],
        monarchSeatId: 1,
        initiativeSeatId: 2,
        ringLevelsBySeatId: { 1: 3 },
        dayNight: 'night',
        extraTurnSeatIds: [1],
      })
      turnState[parentSym] = { leaked: true }

      const startEvents: any[] = []
      const started = beginSubgame(seats, turnState, { variant: 'shahrazad' }, startEvents)
      expect(started.ok).toBe(true)

      // Parent turnState fields & Symbol keys must NOT leak into subgame
      expect(turnState.epicLockedSeatIds).toEqual([])
      expect(turnState.monarchSeatId).toBeNull()
      expect(turnState.initiativeSeatId).toBeNull()
      expect(turnState.ringLevelsBySeatId).toEqual({})
      expect(turnState.dayNight).toBeNull()
      expect(turnState.extraTurnSeatIds).toEqual([])
      expect(turnState[parentSym]).toBeUndefined()

      // Mutate subgame state: add a Symbol key and dirty battlefield permanent (counters, copy, awaken, mutate, stickers, face-down)
      turnState[subgameSym] = { shouldBeClearedOnExit: true }
      const dirtyCard = seat1.mainDeck.pop()
      const mutatedUnder = seat1.mainDeck.pop()
      dirtyCard.plusOneCounters = 4
      dirtyCard.loreCounters = 2
      dirtyCard.shieldCounters = 1
      dirtyCard.damageMarked = 3
      dirtyCard.isManifestedFaceDown = true
      dirtyCard.isTransformed = true
      dirtyCard.stickers = ['Cool Sticker']
      dirtyCard.awakenedLandOriginal = {
        typeLine: 'Basic Land — Forest',
        power: undefined,
        toughness: undefined,
      }
      dirtyCard.type_line = 'Land Creature — Forest Elemental'
      dirtyCard.power = '3'
      dirtyCard.toughness = '3'
      dirtyCard.mutateStack = [dirtyCard, mutatedUnder]
      dirtyCard[Symbol('cardTransient')] = true
      seat1.battlefieldCards.push(dirtyCard)
      seat1.battlefieldCount = 1

      const finishEvents: any[] = []
      const finished = finishSubgame(seats, turnState, 1, finishEvents)
      expect(finished.ok).toBe(true)

      // Subgame Symbol key must be cleared on exit, and parent fields restored
      expect(turnState[subgameSym]).toBeUndefined()
      expect(Object.getOwnPropertySymbols(turnState)).toHaveLength(0)
      expect(turnState.monarchSeatId).toBe(1)
      expect(turnState.initiativeSeatId).toBe(2)
      expect(turnState.dayNight).toBe('night')
      expect(turnState.epicLockedSeatIds).toEqual([1])
      expect(turnState.extraTurnSeatIds).toEqual([1])

      // Returned cards in parent library must be fully cleaned AND include both mutate components
      const returnedDirty = seat1.mainDeck.find((c: any) => c.id === dirtyCard.id)
      const returnedMutatedUnder = seat1.mainDeck.find((c: any) => c.id === mutatedUnder.id)
      expect(returnedDirty).toBeDefined()
      expect(returnedMutatedUnder).toBeDefined()
      expect(returnedDirty.plusOneCounters).toBe(0)
      expect(returnedDirty.loreCounters).toBeUndefined()
      expect(returnedDirty.shieldCounters).toBeUndefined()
      expect(returnedDirty.damageMarked).toBe(0)
      expect(returnedDirty.isManifestedFaceDown).toBeUndefined()
      expect(returnedDirty.isTransformed).toBeUndefined()
      expect(returnedDirty.stickers).toBeUndefined()
      expect(returnedDirty.mutateStack).toBeUndefined()
      expect(returnedDirty.awakenedLandOriginal).toBeUndefined()
      expect(returnedDirty.type_line).toBe('Basic Land — Forest')
      expect(returnedDirty.power).toBeUndefined()
      expect(returnedDirty.toughness).toBeUndefined()
      expect(Object.getOwnPropertySymbols(returnedDirty)).toHaveLength(0)
    })
  })

  describe('Item 6: dice-rolled in rules-resolution.mjs emits dieSides', () => {
    it('emits dieSides on dice-rolled when Neverwinter Hydra resolves with X > 0', () => {
      const seat1 = makeSeat(1)
      const seat2 = makeSeat(2)
      const seats = [seat1, seat2]
      const hydraCard = cardCopy('Neverwinter Hydra', 'hydra-1', 1, { spellXValue: 2 })
      const turnState = makeTurnState({
        stack: [
          {
            id: 'hydra-spell',
            kind: 'spell',
            permanentType: 'creature',
            controllerSeatId: 1,
            ownerSeatId: 1,
            sourceCardId: 'hydra-1',
            xValue: 2,
            cardSnapshot: hydraCard,
            label: 'Neverwinter Hydra',
            instructions: [],
          },
        ],
      })

      const res = resolveTopOfStack(seats, turnState, [])
      expect(res.ok, res.error).toBe(true)

      const diceEvents = (res.events ?? []).filter((e: any) => e.type === 'dice-rolled')
      expect(diceEvents).toHaveLength(1)
      expect(diceEvents[0].dieSides).toBe(6)
      expect(diceEvents[0].sides).toBe(6)
      expect(diceEvents[0].results).toHaveLength(2)
    })
  })
})
