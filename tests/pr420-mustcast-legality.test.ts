// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderAppShell } from '../src/app-shell.ts'
import type { HandCard, SeatSnapshot } from '../src/models.ts'
import { createEffectDecisionDialog } from '../src/features/effect-decision-dialog.ts'
import {
  answerProcedure,
  startProcedure,
} from '../server/engine/index.mjs'
import {
  canDeclineCastOffer,
  canLegallyCastOfferOption,
  parseAnswer,
} from '../server/engine/decisions.mjs'
import { getCardSpellSummary } from '../server/card-rules.mjs'
import { getEffectDecisionActions } from '../server/ai/decision-responder.mjs'
import { createRng } from '../server/ai/rng.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

const TEST_CARD_NAMES = [
  'Abrade',
  'Divination',
  'Drannith Magistrate',
  'Goblin Electromancer',
  "Grafdigger's Cage",
  'Grizzly Bears',
  'Island',
  'Kopala, Warden of Waves',
  'Lightning Bolt',
  'Opt',
  'Rule of Law',
  'Swords to Plowshares',
  'Teferi, Time Raveler',
  'Thalia, Guardian of Thraben',
  'Trinisphere',
]

let catalogCards: Map<string, any>

beforeAll(async () => {
  catalogCards = await loadCommanderCardMap(TEST_CARD_NAMES)
})

function polyfillDialogs(): void {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
  }
}

function makeServerSeat(id: number, overrides: Record<string, any> = {}) {
  return {
    id,
    seat: `Seat ${id}`,
    playerName: `Player ${id}`,
    resumeToken: `token-${id}`,
    isEliminated: false,
    lifeTotal: 20,
    energyCounters: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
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

function openMustCastProcedure(seats: any[], turnState: any, card: any, zone = 'exile', castSpec: Record<string, any> = { free: true }) {
  const owner = seats.find((s) => s.id === (card.ownerSeatId ?? 1))!
  const zoneField = zone === 'hand' ? 'handCards'
    : zone === 'graveyard' ? 'graveyardCards'
    : zone === 'library' ? 'mainDeck'
    : 'exileCards'
  owner[zoneField].push(card)

  const res = startProcedure(seats, turnState, {
    kind: 'effect',
    controllerSeatId: 1,
    label: 'Must-Cast Test',
    initialBindings: { offered: [{ cardId: card.id, seatId: owner.id }] },
    program: [
      {
        do: 'offerCast',
        chooser: { seat: 1 },
        cardsFrom: 'offered',
        cast: castSpec,
        mustCast: true,
        bind: 'castResult',
        prompt: `Cast ${card.name} if able.`,
      },
    ],
  }, [])
  expect(res.status).toBe('waiting')
  return turnState.pendingKeywordChoice
}

describe('PR #420 Item 2.8: Server-validated board legality for mustCast castOffer', () => {
  it('rejects declining a playable mustCast modal spell (Abrade with a creature on battlefield)', () => {
    const abrade = makeCard('Abrade', 'abrade-1', {
      type_line: 'Instant',
      mana_cost: '{1}{R}',
      cmc: 2,
      colors: ['R'],
    })
    const bear = makeCard('Grizzly Bears', 'bear-1', {
      type_line: 'Creature — Bear',
      mana_cost: '{1}{G}',
      cmc: 2,
      power: '2',
      toughness: '2',
      ownerSeatId: 2,
    })
    const seats = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [bear] }),
    ]
    const turnState = makeTurnState()

    const pending = openMustCastProcedure(seats, turnState, abrade, 'exile', { free: true })
    expect(pending.decision.type).toBe('castOffer')
    expect(pending.decision.mustCast).toBe(true)
    expect(pending.decision.canDeclineMustCast).toBe(false)

    // Server rejects decline via answerProcedure and parseAnswer
    const answered = answerProcedure(seats, turnState, pending, 1, { value: 'decline' })
    expect(answered.ok).toBe(false)
    expect(answered.error).toBe('You must cast this spell.')
    expect(parseAnswer(pending.decision, { value: 'decline' }, { seats, turnState })).toEqual({
      error: 'You must cast this spell.',
    })
  })

  it('allows declining a mustCast modal spell (Abrade) when there are 0 legal targets on the board', () => {
    const abrade = makeCard('Abrade', 'abrade-2', {
      type_line: 'Instant',
      mana_cost: '{1}{R}',
      cmc: 2,
      colors: ['R'],
    })
    const seats = [
      makeServerSeat(1),
      makeServerSeat(2),
    ]
    const turnState = makeTurnState()

    const pending = openMustCastProcedure(seats, turnState, abrade, 'exile', { free: true })
    expect(pending.decision.canDeclineMustCast).toBe(true)

    const answered = answerProcedure(seats, turnState, pending, 1, { value: 'decline' })
    expect(answered.ok).toBe(true)
    expect(turnState.pendingKeywordChoice).toBeNull()
  })

  it('allows declining a mustCast spell blocked by Rule of Law (already cast 1 spell this turn)', () => {
    const divination = makeCard('Divination', 'div-1', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const ruleOfLaw = makeCard('Rule of Law', 'rol-1', {
      type_line: 'Enchantment',
      mana_cost: '{2}{W}',
      cmc: 3,
      ownerSeatId: 2,
    })
    const seats = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [ruleOfLaw] }),
    ]

    // With 0 spells cast this turn -> MUST cast (cannot decline)
    const tsZero = makeTurnState({ spellCastCountsBySeatThisTurn: { 1: 0 } })
    const pendingZero = openMustCastProcedure(seats, tsZero, divination, 'exile', { free: true })
    expect(pendingZero.decision.canDeclineMustCast).toBe(false)
    expect(answerProcedure(seats, tsZero, pendingZero, 1, { value: 'decline' }).ok).toBe(false)

    // With 1 spell already cast this turn -> blocked by Rule of Law, CAN decline
    seats[0].exileCards = []
    const divination2 = makeCard('Divination', 'div-2', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const tsOne = makeTurnState({ spellCastCountsBySeatThisTurn: { 1: 1 } })
    const pendingOne = openMustCastProcedure(seats, tsOne, divination2, 'exile', { free: true })
    expect(pendingOne.decision.canDeclineMustCast).toBe(true)
    const answered = answerProcedure(seats, tsOne, pendingOne, 1, { value: 'decline' })
    expect(answered.ok).toBe(true)
    expect(tsOne.pendingKeywordChoice).toBeNull()
  })

  it('allows declining a mustCast spell from exile blocked by opponent Drannith Magistrate', () => {
    const divination = makeCard('Divination', 'div-dm', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const drannith = makeCard('Drannith Magistrate', 'dm-1', {
      type_line: 'Creature — Human Wizard',
      mana_cost: '{1}{W}',
      cmc: 2,
      power: '1',
      toughness: '3',
      ownerSeatId: 2,
    })
    const seats = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [drannith] }),
    ]
    const turnState = makeTurnState()

    const pending = openMustCastProcedure(seats, turnState, divination, 'exile', { free: true })
    expect(pending.decision.canDeclineMustCast).toBe(true)

    const answered = answerProcedure(seats, turnState, pending, 1, { value: 'decline' })
    expect(answered.ok).toBe(true)
    expect(turnState.pendingKeywordChoice).toBeNull()

    // Casting from hand is NOT blocked by Drannith Magistrate -> cannot decline
    const handDiv = makeCard('Divination', 'div-hand', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const tsHand = makeTurnState()
    const pendingHand = openMustCastProcedure(seats, tsHand, handDiv, 'hand', { free: true })
    expect(pendingHand.decision.canDeclineMustCast).toBe(false)
    expect(answerProcedure(seats, tsHand, pendingHand, 1, { value: 'decline' }).ok).toBe(false)
  })

  it('allows declining a mustCast spell blocked by opponent Teferi, Time Raveler on opponent turn or non-empty stack', () => {
    const opt = makeCard('Opt', 'opt-tef', {
      type_line: 'Instant',
      mana_cost: '{U}',
      cmc: 1,
      colors: ['U'],
    })
    const teferi = makeCard('Teferi, Time Raveler', 'tef-1', {
      type_line: 'Legendary Planeswalker — Teferi',
      mana_cost: '{1}{W}{U}',
      cmc: 3,
      ownerSeatId: 2,
    })
    const seats = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [teferi] }),
    ]
    // Opponent's turn: sorcery timing is impossible
    const turnState = makeTurnState({ activeSeatId: 2, step: 'precombatMain' })

    const pending = openMustCastProcedure(seats, turnState, opt, 'exile', { free: true })
    expect(pending.decision.canDeclineMustCast).toBe(true)

    const answered = answerProcedure(seats, turnState, pending, 1, { value: 'decline' })
    expect(answered.ok).toBe(true)
    expect(turnState.pendingKeywordChoice).toBeNull()
  })

  it('allows declining a mustCast spell from graveyard blocked by Grafdigger\'s Cage', () => {
    const divination = makeCard('Divination', 'div-cage', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const cage = makeCard("Grafdigger's Cage", 'cage-1', {
      type_line: 'Artifact',
      mana_cost: '{1}',
      cmc: 1,
      ownerSeatId: 2,
    })
    const seats = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [cage] }),
    ]
    const turnState = makeTurnState()

    const pending = openMustCastProcedure(seats, turnState, divination, 'graveyard', { free: true })
    expect(pending.decision.canDeclineMustCast).toBe(true)
    expect(answerProcedure(seats, turnState, pending, 1, { value: 'decline' }).ok).toBe(true)
  })

  it('allows declining a mustCast free spell blocked by Trinisphere when chooser has 0 mana, and rejects when chooser can pay {3}', () => {
    const divination = makeCard('Divination', 'div-tri-1', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const trinisphere = makeCard('Trinisphere', 'tri-1', {
      type_line: 'Artifact',
      mana_cost: '{3}',
      cmc: 3,
      rotation: 0,
      ownerSeatId: 2,
    })
    const seatsNoMana = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [trinisphere] }),
    ]
    const tsNoMana = makeTurnState()
    const pendingNoMana = openMustCastProcedure(seatsNoMana, tsNoMana, divination, 'exile', { free: true })
    expect(pendingNoMana.decision.canDeclineMustCast).toBe(true)
    expect(answerProcedure(seatsNoMana, tsNoMana, pendingNoMana, 1, { value: 'decline' }).ok).toBe(true)

    // With 3 untapped Islands on battlefield -> Trinisphere {3} IS payable -> cannot decline
    const islands = [1, 2, 3].map((i) => makeCard('Island', `isl-${i}`, {
      type_line: 'Basic Land — Island',
      basicLandManaColor: 'blue',
      landManaOptions: ['blue'],
      ownerSeatId: 1,
    }))
    const divination2 = makeCard('Divination', 'div-tri-2', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const seatsWithMana = [
      makeServerSeat(1, { battlefieldCards: islands }),
      makeServerSeat(2, { battlefieldCards: [trinisphere] }),
    ]
    const tsWithMana = makeTurnState()
    const pendingWithMana = openMustCastProcedure(seatsWithMana, tsWithMana, divination2, 'exile', { free: true })
    expect(pendingWithMana.decision.canDeclineMustCast).toBe(false)
    expect(answerProcedure(seatsWithMana, tsWithMana, pendingWithMana, 1, { value: 'decline' }).ok).toBe(false)
  })

  it('allows declining a mustCast free noncreature spell taxed by Thalia when chooser has 0 mana', () => {
    const divination = makeCard('Divination', 'div-thalia', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const thalia = makeCard('Thalia, Guardian of Thraben', 'thalia-1', {
      type_line: 'Legendary Creature — Human Soldier',
      mana_cost: '{1}{W}',
      cmc: 2,
      power: '2',
      toughness: '1',
      ownerSeatId: 2,
    })
    const seats = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [thalia] }),
    ]
    const turnState = makeTurnState()

    const pending = openMustCastProcedure(seats, turnState, divination, 'exile', { free: true })
    expect(pending.decision.canDeclineMustCast).toBe(true)
    expect(answerProcedure(seats, turnState, pending, 1, { value: 'decline' }).ok).toBe(true)
  })

  it('exposes canLegallyCastOfferOption and canDeclineCastOffer consistently', () => {
    const divination = makeCard('Divination', 'div-direct', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const seats = [makeServerSeat(1, { exileCards: [divination] }), makeServerSeat(2)]
    const turnState = makeTurnState()
    const option = { id: divination.id, name: divination.name, seatId: 1, zone: 'exile', free: true, spellCard: divination }
    const decision = { type: 'castOffer', chooserSeatId: 1, prompt: 'Cast', sourceZone: 'effect', mustCast: true, options: [option] }

    expect(canLegallyCastOfferOption(seats, turnState, 1, option, decision)).toBe(true)
    expect(canDeclineCastOffer(seats, turnState, decision)).toBe(false)
  })

  it('applies battlefield static spellCostReductions (Goblin Electromancer) against Thalia before Trinisphere', () => {
    const divination = makeCard('Divination', 'div-elec-thalia', {
      type_line: 'Sorcery',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
    })
    const thalia = makeCard('Thalia, Guardian of Thraben', 'thalia-elec-1', {
      type_line: 'Legendary Creature — Human Soldier',
      mana_cost: '{1}{W}',
      cmc: 2,
      power: '2',
      toughness: '1',
      ownerSeatId: 2,
    })
    const electromancer = makeCard('Goblin Electromancer', 'elec-1', {
      type_line: 'Creature — Goblin Wizard',
      mana_cost: '{U}{R}',
      cmc: 2,
      power: '2',
      toughness: '2',
      ownerSeatId: 1,
    })
    const seats = [
      makeServerSeat(1, { battlefieldCards: [electromancer] }),
      makeServerSeat(2, { battlefieldCards: [thalia] }),
    ]
    const turnState = makeTurnState()

    // Thalia (+{1}) + Goblin Electromancer (-{1}) = net {0} at 0 mana -> MUST cast, cannot decline
    const pending = openMustCastProcedure(seats, turnState, divination, 'exile', { free: true })
    expect(pending.decision.canDeclineMustCast).toBe(false)
    expect(answerProcedure(seats, turnState, pending, 1, { value: 'decline' }).ok).toBe(false)
  })

  it('allows declining when a target-taxed permanent (Kopala) is the ONLY legal target at 0 mana, and rejects with an untaxed target or enough mana', () => {
    const kopala = makeCard('Kopala, Warden of Waves', 'kopala-1', {
      type_line: 'Legendary Creature — Merfolk Wizard',
      mana_cost: '{1}{U}{U}',
      cmc: 3,
      power: '2',
      toughness: '2',
      ownerSeatId: 2,
    })

    // 1. Kopala is the ONLY legal creature target and chooser has 0 mana -> CAN decline
    const swords1 = makeCard('Swords to Plowshares', 'stp-1', {
      type_line: 'Instant',
      mana_cost: '{W}',
      cmc: 1,
      colors: ['W'],
    })
    const seatsOnlyKopala = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [kopala] }),
    ]
    const ts1 = makeTurnState()
    const pending1 = openMustCastProcedure(seatsOnlyKopala, ts1, swords1, 'exile', { free: true })
    expect(pending1.decision.canDeclineMustCast).toBe(true)
    expect(answerProcedure(seatsOnlyKopala, ts1, pending1, 1, { value: 'decline' }).ok).toBe(true)

    // 2. Kopala + untaxed Grizzly Bears at 0 mana -> CAN legally target Grizzly Bears for {0} -> CANNOT decline
    const swords2 = makeCard('Swords to Plowshares', 'stp-2', {
      type_line: 'Instant',
      mana_cost: '{W}',
      cmc: 1,
      colors: ['W'],
    })
    const bear = makeCard('Grizzly Bears', 'bear-untaxed', {
      type_line: 'Creature — Bear',
      mana_cost: '{1}{G}',
      cmc: 2,
      power: '2',
      toughness: '2',
      ownerSeatId: 2,
    })
    const seatsWithUntaxed = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [kopala, bear] }),
    ]
    const ts2 = makeTurnState()
    const pending2 = openMustCastProcedure(seatsWithUntaxed, ts2, swords2, 'exile', { free: true })
    expect(pending2.decision.canDeclineMustCast).toBe(false)
    expect(answerProcedure(seatsWithUntaxed, ts2, pending2, 1, { value: 'decline' }).ok).toBe(false)

    // 3. Only Kopala on board, but chooser has 2 untapped Islands -> CAN pay {2} tax -> CANNOT decline
    const swords3 = makeCard('Swords to Plowshares', 'stp-3', {
      type_line: 'Instant',
      mana_cost: '{W}',
      cmc: 1,
      colors: ['W'],
    })
    const islands = [1, 2].map((i) => makeCard('Island', `kopala-isl-${i}`, {
      type_line: 'Basic Land — Island',
      basicLandManaColor: 'blue',
      landManaOptions: ['blue'],
      ownerSeatId: 1,
    }))
    const seatsWithMana = [
      makeServerSeat(1, { battlefieldCards: islands }),
      makeServerSeat(2, { battlefieldCards: [kopala] }),
    ]
    const ts3 = makeTurnState()
    const pending3 = openMustCastProcedure(seatsWithMana, ts3, swords3, 'exile', { free: true })
    expect(pending3.decision.canDeclineMustCast).toBe(false)
    expect(answerProcedure(seatsWithMana, ts3, pending3, 1, { value: 'decline' }).ok).toBe(false)
  })

  it('decision-responder builds complete legal cast-rule-spell payloads for targeted (Lightning Bolt) and modal (Abrade) mustCast offers', () => {
    const bear = makeCard('Grizzly Bears', 'ai-bear-1', {
      type_line: 'Creature — Bear',
      mana_cost: '{1}{G}',
      cmc: 2,
      power: '2',
      toughness: '2',
      ownerSeatId: 2,
    })

    const projectPendingForAi = (pending: any) => ({
      ...pending,
      decision: {
        ...pending.decision,
        options: (pending.decision?.options ?? []).map((opt: any) => ({
          ...opt,
          spellCard: opt.spellCard
            ? {
                ...opt.spellCard,
                rulesSpell: {
                  ...opt.spellCard.rulesSpell,
                  ...getCardSpellSummary(opt.spellCard),
                },
              }
            : opt.spellCard,
        })),
      },
    })

    // 1. Targeted spell: Lightning Bolt
    const bolt = makeCard('Lightning Bolt', 'ai-bolt-1', {
      type_line: 'Instant',
      mana_cost: '{R}',
      cmc: 1,
      colors: ['R'],
    })
    const seatsBolt = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [bear] }),
    ]
    const tsBolt = makeTurnState()
    const pendingBolt = projectPendingForAi(openMustCastProcedure(seatsBolt, tsBolt, bolt, 'exile', { free: true }))
    expect(pendingBolt.decision.canDeclineMustCast).toBe(false)

    const boltActions = getEffectDecisionActions(seatsBolt, tsBolt, seatsBolt[0], pendingBolt, createRng(1))
    expect(boltActions.some((a) => a.event === 'resolve-keyword-choice' && a.payload?.value === 'decline')).toBe(false)
    const boltCast = boltActions.find((a) => a.event === 'cast-rule-spell')
    expect(boltCast).toBeDefined()
    expect(boltCast!.payload.cardId).toBe('ai-bolt-1')
    expect(boltCast!.payload.askTargetGroups).toBe(true)
    expect(boltCast!.payload.targetCardId ?? boltCast!.payload.targetSeatId).toBeDefined()

    // 2. Modal spell: Abrade with a creature on battlefield
    const abrade = makeCard('Abrade', 'ai-abrade-1', {
      type_line: 'Instant',
      mana_cost: '{1}{R}',
      cmc: 2,
      colors: ['R'],
    })
    const seatsAbrade = [
      makeServerSeat(1),
      makeServerSeat(2, { battlefieldCards: [bear] }),
    ]
    const tsAbrade = makeTurnState()
    const pendingAbrade = projectPendingForAi(openMustCastProcedure(seatsAbrade, tsAbrade, abrade, 'exile', { free: true }))
    expect(pendingAbrade.decision.canDeclineMustCast).toBe(false)

    const abradeActions = getEffectDecisionActions(seatsAbrade, tsAbrade, seatsAbrade[0], pendingAbrade, createRng(1))
    expect(abradeActions.some((a) => a.event === 'resolve-keyword-choice' && a.payload?.value === 'decline')).toBe(false)
    const abradeCast = abradeActions.find((a) => a.event === 'cast-rule-spell')
    expect(abradeCast).toBeDefined()
    expect(abradeCast!.payload.cardId).toBe('ai-abrade-1')
    expect(abradeCast!.payload.askTargetGroups).toBe(true)
    expect(abradeCast!.payload.modeIndexes).toEqual([0])
    expect(abradeCast!.payload.modeTargets).toEqual({ 0: { targetCardId: 'ai-bear-1' } })
  })
})

describe('PR #420 Item 2.8: effect-decision-dialog renders "It can’t be cast" iff canDeclineMustCast === true', () => {
  beforeEach(() => {
    polyfillDialogs()
    document.body.innerHTML = renderAppShell()
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  function makeUiHandCard(overrides: Partial<HandCard> = {}): HandCard {
    return {
      id: 'card-1',
      name: 'Abrade',
      imageUrl: '/abrade.webp',
      mana_cost: '{1}{R}',
      type_line: 'Instant',
      oracle_text: 'Choose one — Deal 3 damage to target creature; or destroy target artifact.',
      rulesSpell: {
        speed: 'instant',
        modeCount: { min: 1, max: 1 },
        modes: [
          { label: 'Deal 3 damage to target creature', targetKind: 'creature' },
          { label: 'Destroy target artifact', targetKind: 'permanent' },
        ],
      },
      ...overrides,
    } as any
  }

  function makeUiSeat(pendingRulesChoice: any): SeatSnapshot {
    return {
      id: 1,
      seat: 'Seat 1',
      color: 'blue',
      playerName: 'Player 1',
      occupied: true,
      isMine: true,
      life: 20,
      poison: 0,
      energy: 0,
      experience: 0,
      rad: 0,
      speed: null,
      ringLevel: 0,
      maxHandSize: 7,
      handCount: 0,
      handCards: [],
      libraryCount: 40,
      graveyardCount: 0,
      graveyardCards: [],
      exileCount: 0,
      exileCards: [],
      commandZoneCards: [],
      battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      pendingRulesChoice,
    } as unknown as SeatSnapshot
  }

  it('hides "It can’t be cast" when canDeclineMustCast === false even for modal spells, and shows it when canDeclineMustCast === true even for simple spells', () => {
    const modalSpell = makeUiHandCard()
    const simpleSpell = makeUiHandCard({
      id: 'div-1',
      name: 'Divination',
      type_line: 'Sorcery',
      rulesSpell: { speed: 'sorcery' },
    })

    let seat = makeUiSeat({
      kind: 'effect-decision',
      stackObjectId: 'so-1',
      sourceCardName: 'Sunbird’s Invocation',
      instructionIndex: 0,
      chooserSeatId: 1,
      decision: {
        type: 'castOffer',
        chooserSeatId: 1,
        prompt: 'Cast the spell if able.',
        sourceZone: 'effect',
        mustCast: true,
        canDeclineMustCast: false,
        options: [{ id: 'card-1', name: 'Abrade', seatId: 1, free: true, spellCard: modalSpell }],
      },
    })

    const dialog = createEffectDecisionDialog({
      ownedSeat: () => seat,
      castFromZone: vi.fn(),
      onStateChange: vi.fn(),
      onOpenKeywordChoice: vi.fn(),
      setDeckStatus: vi.fn(),
    })

    // 1. Playable modal spell (canDeclineMustCast: false) -> NO "It can’t be cast" button
    dialog.syncFromSeat(seat)
    dialog.renderDialogs()
    let buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('#keyword-choice-options button'))
    expect(buttons.some((b) => b.textContent === 'It can’t be cast')).toBe(false)

    // 2. Simple untargeted spell blocked on board (canDeclineMustCast: true) -> SHOWS "It can’t be cast" button
    seat = makeUiSeat({
      kind: 'effect-decision',
      stackObjectId: 'so-2',
      sourceCardName: 'Wild Evocation',
      instructionIndex: 0,
      chooserSeatId: 1,
      decision: {
        type: 'castOffer',
        chooserSeatId: 1,
        prompt: 'Cast the spell if able.',
        sourceZone: 'effect',
        mustCast: true,
        canDeclineMustCast: true,
        options: [{ id: 'div-1', name: 'Divination', seatId: 1, free: true, spellCard: simpleSpell }],
      },
    })
    dialog.syncFromSeat(seat)
    dialog.renderDialogs()
    buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('#keyword-choice-options button'))
    expect(buttons.some((b) => b.textContent === 'It can’t be cast')).toBe(true)
  })
})
