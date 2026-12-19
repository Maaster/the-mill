import { beforeAll, describe, expect, it } from 'vitest'
import {
  answerProcedure,
  startProcedure,
} from '../server/engine/index.mjs'
import {
  castSpell,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { isFaceDownInExile } from '../server/engine/exile-and-escape-helpers.mjs'
import { canViewerSeeExileCardIdentity } from '../server/view/visibility-rules.mjs'
import { revealMorphedCard } from '../server/table/zone-exit-cleanup.mjs'
import { getEffectDecisionActions } from '../server/ai/decision-responder.mjs'
import { createRng } from '../server/ai/rng.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

const TEST_CARD_NAMES = [
  'Cast Down',
  'Counterspell',
  'Grizzly Bears',
  'Isamaru, Hound of Konda',
  'Library of Leng',
  'Lightning Bolt',
  'Mountain',
  'Noxious Vapors',
  'Opt',
  'Prey Upon',
  'Pull from Eternity',
  'Shock',
  'Sirocco',
  'Swords to Plowshares',
]

let catalogCards: Map<string, any>

beforeAll(async () => {
  catalogCards = await loadCommanderCardMap(TEST_CARD_NAMES)
})

function makeSeat(id: number, overrides: Record<string, any> = {}) {
  return {
    id,
    occupied: true,
    seat: `Seat ${id}`,
    playerName: `Player ${id}`,
    resumeToken: `token-${id}`,
    isEliminated: false,
    lifeTotal: 20,
    energyCounters: 0,
    manaCounters: { white: 5, blue: 5, black: 5, red: 5, green: 5, colorless: 5 },
    battlefieldCards: [] as any[],
    handCards: [] as any[],
    graveyardCards: [] as any[],
    exileCards: [] as any[],
    mainDeck: [] as any[],
    sideboard: [] as any[],
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, any> = {}): any {
  return {
    rulesEnabled: true,
    gameOver: false,
    turnNumber: 1,
    activeSeatId: 1,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as any[],
    continuousEffects: [] as any[],
    playerEffects: [] as any[],
    spellCastCountsBySeatThisTurn: {} as Record<number, number>,
    noncreatureSpellCastCountsBySeatThisTurn: {} as Record<number, number>,
    spellsCastThisTurn: [] as any[],
    pendingKeywordChoice: null as any,
    pendingProcedure: undefined as any,
    ...overrides,
  }
}

function makeCard(name: string, id: string, extra: Record<string, any> = {}): any {
  const base = catalogCards.get(name)
  if (!base) throw new Error(`Missing catalog card: ${name}`)
  const card: Record<string, any> = {
    ...structuredClone(base),
    id,
    ownerSeatId: 1,
    rotation: 0,
    isFlipped: false,
    ...extra,
  }
  const rulesSpell = getCardSpellSummary(card)
  if (rulesSpell) card.rulesSpell = rulesSpell
  return card
}

describe('PR #420 Round 3 — Sub-item 1.2: discard auto-discard without redundant chooseOption prompts', () => {
  it('auto-discards all eligible cards directly when !optional && !upTo && count >= eligible.length and preserves events & binding', () => {
    const seats = [
      makeSeat(1, {
        handCards: [
          makeCard('Shock', 's1'),
          makeCard('Lightning Bolt', 'b1'),
          makeCard('Mountain', 'm1'),
        ],
      }),
      makeSeat(2),
    ]
    const turnState = makeTurnState()
    const events: any[] = []

    const res = startProcedure(seats, turnState, {
      kind: 'effect',
      controllerSeatId: 1,
      label: 'Auto-Discard Test',
      program: [
        {
          op: 'discard',
          player: 'you',
          count: 100,
          where: { not: { types: ['Land'] } },
          bind: 'discardedCards',
        },
        {
          op: 'gainLife',
          players: 'you',
          amount: { boundCards: 'discardedCards' },
        },
      ],
    }, events)

    expect(res.status).toBe('done')
    expect(turnState.pendingKeywordChoice).toBeNull()
    expect(seats[0].handCards.map((c) => c.id)).toEqual(['m1'])
    expect(seats[0].graveyardCards.map((c) => c.id)).toEqual(['s1', 'b1'])
    expect(events.filter((e) => e.type === 'card-discarded').map((e) => e.cardId)).toEqual(['s1', 'b1'])
    // Proves step.bind ('discardedCards') bound both discarded cards
    expect(seats[0].lifeTotal).toBe(22)
  })

  it('still emits chooseOption when Library of Leng offers a library-top replacement', () => {
    const seats = [
      makeSeat(1, {
        battlefieldCards: [makeCard('Library of Leng', 'lol-1')],
        handCards: [makeCard('Shock', 's1')],
      }),
      makeSeat(2),
    ]
    const turnState = makeTurnState()

    const res = startProcedure(seats, turnState, {
      kind: 'effect',
      controllerSeatId: 1,
      label: 'Library of Leng Discard Test',
      program: [
        { op: 'discard', player: 'you', count: 1, where: { types: ['Instant'] } },
      ],
    }, [])

    expect(res.status).toBe('waiting')
    expect(turnState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    const values = turnState.pendingKeywordChoice.decision.options.map((o: any) => o.value)
    expect(values).toContain('s1')
    expect(values).toContain('library-top:s1')
  })

  it('Sirocco emits 0 chooseOption discard prompts when target player declines to pay 4 life', () => {
    const sirocco = makeCard('Sirocco', 'sirocco-1', { ownerSeatId: 1 })
    const seats = [
      makeSeat(1, { handCards: [sirocco] }),
      makeSeat(2, {
        handCards: [
          makeCard('Counterspell', 'cs-1', { ownerSeatId: 2 }),
          makeCard('Opt', 'opt-1', { ownerSeatId: 2 }),
        ],
      }),
    ]
    const turnState = makeTurnState()

    const cast = castSpell(seats, turnState, 1, sirocco.id, getCardSpellDefinition(sirocco), { targetSeatId: 2 })
    expect(cast.ok).toBe(true)

    const resolve = resolveTopOfStack(seats, turnState)
    expect(resolve.ok).toBe(true)

    const seenDecisionTypes: string[] = []
    // Answer 'yes' (pay 4 life) for the first blue instant, then 'no' (discard) for the second
    const answers = ['yes', 'no']
    let answerIdx = 0
    while (turnState.pendingKeywordChoice) {
      const decision = turnState.pendingKeywordChoice.decision
      seenDecisionTypes.push(decision.type)
      expect(decision.type).not.toBe('chooseOption')
      const nextValue = answers[answerIdx++]
      expect(nextValue).toBeDefined()
      const answered = resolvePendingKeywordChoice(seats, turnState, decision.chooserSeatId, { value: nextValue })
      expect(answered.ok).toBe(true)
    }

    expect(seenDecisionTypes).toEqual(['yesNo', 'yesNo'])
    expect(seats[1].lifeTotal).toBe(16)
    expect(seats[1].handCards).toHaveLength(1)
    expect(seats[1].graveyardCards).toHaveLength(1)
  })

  it('Noxious Vapors emits 0 chooseOption discard prompts after choosing kept cards', () => {
    const vapors = makeCard('Noxious Vapors', 'nv-1', { ownerSeatId: 1 })
    const seats = [
      makeSeat(1, { handCards: [vapors] }),
      makeSeat(2, {
        handCards: [
          makeCard('Shock', 'r1', { ownerSeatId: 2 }),
          makeCard('Lightning Bolt', 'r2', { ownerSeatId: 2 }),
          makeCard('Mountain', 'lnd', { ownerSeatId: 2 }),
        ],
      }),
    ]
    const turnState = makeTurnState()

    const cast = castSpell(seats, turnState, 1, vapors.id, getCardSpellDefinition(vapors), {})
    expect(cast.ok).toBe(true)

    const resolve = resolveTopOfStack(seats, turnState)
    expect(resolve.ok).toBe(true)

    const seenDecisionTypes: string[] = []
    while (turnState.pendingKeywordChoice) {
      const decision = turnState.pendingKeywordChoice.decision
      seenDecisionTypes.push(decision.type)
      expect(decision.type).not.toBe('chooseOption')
      expect(decision.type).toBe('chooseObjects')
      const answered = resolvePendingKeywordChoice(seats, turnState, decision.chooserSeatId, { values: ['r1'] })
      expect(answered.ok).toBe(true)
    }

    expect(seenDecisionTypes).toEqual(['chooseObjects'])
    expect(seats[1].handCards.map((c) => c.id)).toEqual(['r1', 'lnd'])
    expect(seats[1].graveyardCards.map((c) => c.id)).toEqual(['r2'])
  })
})

describe('PR #420 Round 3 — Sub-item 3: Pull from Eternity face-down in exile & revealMorphedCard isFlipped cleanup', () => {
  it('Pull from Eternity rejects faceDown, exiledFaceDown, isForetoldFaceDown, isHideawayFaceDown, and isFlipped exiled cards', () => {
    const faceDownFlags: Array<Record<string, any>> = [
      { faceDown: true },
      { exiledFaceDown: true },
      { isForetoldFaceDown: true },
      { isHideawayFaceDown: true },
      { isFlipped: true },
    ]

    for (const [idx, flagObj] of faceDownFlags.entries()) {
      const pull = makeCard('Pull from Eternity', `pull-${idx}`, { ownerSeatId: 1 })
      const exiled = makeCard('Grizzly Bears', `ex-${idx}`, { ownerSeatId: 2, ...flagObj })
      expect(isFaceDownInExile(exiled)).toBe(true)

      const seats = [
        makeSeat(1, { handCards: [pull] }),
        makeSeat(2, { exileCards: [exiled] }),
      ]
      const turnState = makeTurnState()

      const cast = castSpell(seats, turnState, 1, pull.id, getCardSpellDefinition(pull), { targetCardId: exiled.id })
      expect(cast.ok).toBe(false)
    }
  })

  it('Pull from Eternity accepts a normal face-up exiled card and puts it into its owner graveyard', () => {
    const pull = makeCard('Pull from Eternity', 'pull-ok', { ownerSeatId: 1 })
    const exiled = makeCard('Grizzly Bears', 'ex-ok', { ownerSeatId: 2 })
    expect(isFaceDownInExile(exiled)).toBe(false)

    const seats = [
      makeSeat(1, { handCards: [pull] }),
      makeSeat(2, { exileCards: [exiled] }),
    ]
    const turnState = makeTurnState()

    const cast = castSpell(seats, turnState, 1, pull.id, getCardSpellDefinition(pull), { targetCardId: exiled.id })
    expect(cast.ok).toBe(true)
    const resolved = resolveTopOfStack(seats, turnState)
    expect(resolved.ok).toBe(true)
    expect(seats[1].graveyardCards.map((c) => c.id)).toContain('ex-ok')
    expect(seats[1].exileCards.map((c) => c.id)).not.toContain('ex-ok')
  })

  it('isFaceDownInExile recognizes isFlipped and revealMorphedCard clears all rules face-down flags', () => {
    const manualFlip = makeCard('Grizzly Bears', 'manual-flip-1', { ownerSeatId: 1, isFlipped: true })
    expect(isFaceDownInExile(manualFlip)).toBe(true)

    const seats = [makeSeat(1, { exileCards: [manualFlip] }), makeSeat(2)]
    const ts = makeTurnState()
    expect(canViewerSeeExileCardIdentity(seats, ts, 1, manualFlip)).toBe(true)
    expect(canViewerSeeExileCardIdentity(seats, ts, 2, manualFlip)).toBe(false)
    expect(canViewerSeeExileCardIdentity(seats, ts, null, manualFlip)).toBe(false)

    for (const flag of [
      'isMorphedFaceDown',
      'isCybershipCybermanFaceDown',
      'isHorrorFaceDown',
      'isForestLandFaceDown',
      'isMagarFaceDown',
    ]) {
      const fd = makeCard('Grizzly Bears', `fd-${flag}`, { isFlipped: true, [flag]: true })
      revealMorphedCard(fd)
      expect(fd.isFlipped).toBe(false)
      expect(fd[flag]).toBeUndefined()
      expect(isFaceDownInExile(fd)).toBe(false)
    }
  })

  it('face-up exile (Swords to Plowshares) of a Cyberman/Horror/manually-flipped permanent leaves it face-up in exile and legal for Pull from Eternity', () => {
    for (const [idx, extra] of [
      { isFlipped: true, isHorrorFaceDown: true },
      { isFlipped: true, isCybershipCybermanFaceDown: true },
      { isFlipped: true },
    ].entries()) {
      const stp = makeCard('Swords to Plowshares', `stp-${idx}`, { ownerSeatId: 1 })
      const pull = makeCard('Pull from Eternity', `pull-stp-${idx}`, { ownerSeatId: 1 })
      const victim = makeCard('Grizzly Bears', `vic-${idx}`, { ownerSeatId: 2, ...extra })
      const seats = [
        makeSeat(1, { handCards: [stp, pull] }),
        makeSeat(2, { battlefieldCards: [victim] }),
      ]
      const turnState = makeTurnState()

      const castStp = castSpell(seats, turnState, 1, stp.id, getCardSpellDefinition(stp), { targetCardId: victim.id })
      expect(castStp.ok).toBe(true)
      expect(resolveTopOfStack(seats, turnState).ok).toBe(true)

      const exiled = seats[1].exileCards.find((c) => c.id === victim.id)
      expect(exiled).toBeTruthy()
      expect(exiled.isFlipped).toBe(false)
      expect(isFaceDownInExile(exiled)).toBe(false)
      expect(canViewerSeeExileCardIdentity(seats, turnState, null, exiled)).toBe(true)

      const castPull = castSpell(seats, turnState, 1, pull.id, getCardSpellDefinition(pull), { targetCardId: exiled.id })
      expect(castPull.ok).toBe(true)
    }
  })
})

describe('PR #420 Round 3 — Optional Polish: AI castOffer decline guard, targetWhere, and pairedTargetRequirements', () => {
  it('skips castOffer:decline when castOffer:decline is already in failedActionKeys', () => {
    const optCard = makeCard('Opt', 'opt-offer', { ownerSeatId: 1 })
    const seats = [makeSeat(1, { exileCards: [optCard] }), makeSeat(2)]
    const turnState = makeTurnState()

    const res = startProcedure(seats, turnState, {
      kind: 'effect',
      controllerSeatId: 1,
      label: 'Cast Offer Decline Guard Test',
      initialBindings: { offered: [{ cardId: optCard.id, seatId: 1 }] },
      program: [
        {
          do: 'offerCast',
          chooser: { seat: 1 },
          cardsFrom: 'offered',
          cast: { free: true },
          mustCast: true,
          bind: 'castResult',
          prompt: 'Cast Opt if able.',
        },
      ],
    }, [])
    expect(res.status).toBe('waiting')

    const actions = getEffectDecisionActions(
      seats,
      turnState,
      seats[0],
      turnState.pendingKeywordChoice,
      createRng(1),
      { failedActionKeys: new Set(['castOffer:opt-offer', 'castOffer:decline']) },
    )
    expect(actions.some((a: any) => a.actionKey === 'castOffer:decline')).toBe(false)
    expect(actions).toHaveLength(0)

    // Clean up procedure
    expect(answerProcedure(seats, turnState, turnState.pendingKeywordChoice, 1, { value: 'decline' }).ok).toBe(false)
  })

  it('respects summary.targetWhere: Cast Down targets non-Legendary creature instead of Legendary creature', () => {
    const castDown = makeCard('Cast Down', 'cd-1', { ownerSeatId: 1 })
    const isamaru = makeCard('Isamaru, Hound of Konda', 'leg-1', { ownerSeatId: 2, power: '2', toughness: '2' })
    const bear = makeCard('Grizzly Bears', 'nonleg-1', { ownerSeatId: 2, power: '2', toughness: '2' })
    // Give Isamaru higher power so without targetWhere the AI would prefer Isamaru
    isamaru.derivedPower = 5
    bear.derivedPower = 2

    const seats = [
      makeSeat(1, { exileCards: [castDown] }),
      makeSeat(2, { battlefieldCards: [isamaru, bear] }),
    ]
    const turnState = makeTurnState()

    const res = startProcedure(seats, turnState, {
      kind: 'effect',
      controllerSeatId: 1,
      label: 'Cast Down targetWhere Test',
      initialBindings: { offered: [{ cardId: castDown.id, seatId: 1 }] },
      program: [
        {
          do: 'offerCast',
          chooser: { seat: 1 },
          cardsFrom: 'offered',
          cast: { free: true },
          bind: 'castResult',
          prompt: 'You may cast Cast Down.',
        },
      ],
    }, [])
    expect(res.status).toBe('waiting')

    const actions = getEffectDecisionActions(seats, turnState, seats[0], turnState.pendingKeywordChoice, createRng(1))
    const castAction = actions.find((a: any) => a.kind === 'cast-offer')
    expect(castAction).toBeDefined()
    expect(castAction.payload.targetCardId).toBe('nonleg-1')

    // When only the Legendary creature is on the battlefield, AI skips Cast Down
    seats[1].battlefieldCards = [isamaru]
    const actionsNoLegal = getEffectDecisionActions(seats, turnState, seats[0], turnState.pendingKeywordChoice, createRng(1))
    expect(actionsNoLegal.some((a: any) => a.kind === 'cast-offer')).toBe(false)
  })

  it('respects summary.pairedTargetRequirements: Prey Upon picks both own creature and opponent creature', () => {
    const preyUpon = makeCard('Prey Upon', 'pu-1', { ownerSeatId: 1 })
    const myBear = makeCard('Grizzly Bears', 'my-bear', { ownerSeatId: 1 })
    const oppBear = makeCard('Grizzly Bears', 'opp-bear', { ownerSeatId: 2 })

    const seats = [
      makeSeat(1, { exileCards: [preyUpon], battlefieldCards: [myBear] }),
      makeSeat(2, { battlefieldCards: [oppBear] }),
    ]
    const turnState = makeTurnState()

    const res = startProcedure(seats, turnState, {
      kind: 'effect',
      controllerSeatId: 1,
      label: 'Prey Upon Paired Targets Test',
      initialBindings: { offered: [{ cardId: preyUpon.id, seatId: 1 }] },
      program: [
        {
          do: 'offerCast',
          chooser: { seat: 1 },
          cardsFrom: 'offered',
          cast: { free: true },
          bind: 'castResult',
          prompt: 'You may cast Prey Upon.',
        },
      ],
    }, [])
    expect(res.status).toBe('waiting')

    const actions = getEffectDecisionActions(seats, turnState, seats[0], turnState.pendingKeywordChoice, createRng(1))
    const castAction = actions.find((a: any) => a.kind === 'cast-offer')
    expect(castAction).toBeDefined()
    expect(castAction.payload.targetCardId).toBe('my-bear')
    expect(castAction.payload.secondTargetCardId).toBe('opp-bear')
  })
})
