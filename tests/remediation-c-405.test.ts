import { describe, expect, it } from 'vitest'
import { getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { cardHasRule } from '../server/card-rules.mjs'
import { ATTRACTION_METADATA_BY_NAME } from '../server/engine/supplemental-card-metadata.mjs'
import { myraImprintAttraction, ferrisWheelPhaseOut } from '../server/engine/ops/attractions.mjs'
import { rollDie } from '../server/engine/ops/dice.mjs'
import { modify } from '../server/engine/ops/effects.mjs'
import { matchesObject } from '../server/engine/filters.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { executeProgram } from '../server/engine/interpreter.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    resumeToken: `tok-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    mainDeck: [],
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    phasedOutPermanentGroups: [],
    ...overrides,
  }
}

describe('Remediation C (#405): black-bordered ledger-full & subgame card behavior', () => {
  it('Missy triggers only on another nonartifact creature dying and returns it face down tapped as 2/2 Cyberman', () => {
    const missy = {
      id: 'missy-1',
      name: 'Missy',
      type_line: 'Legendary Creature — Time Lord Rogue',
      oracle_text: "Whenever another nonartifact creature dies, return it to the battlefield under your control face down and tapped. It's a 2/2 Cyberman artifact creature.\nAt the beginning of your end step, each opponent faces a villainous choice — Each artifact creature you control deals 1 damage to that opponent, or you draw a card and chaos ensues.",
    }
    const surfaces = getStoredCardSurfaces(missy)
    expect(surfaces).not.toBeNull()
    const diesTrigger = surfaces!.rule.triggeredAbilities.find((t: any) => t.eventType === 'creature-died' || t.eventType === 'permanent-left-battlefield')
    expect(diesTrigger).toBeDefined()
    const progStr = JSON.stringify(diesTrigger)
    expect(progStr).toContain('returnPermanentFromGraveyard')
    expect(progStr).toContain('cyberman')
    expect(progStr).not.toContain('createTokens')

    const endStepTrigger = surfaces!.rule.triggeredAbilities.find((t: any) => t.eventType === 'end-step-begins' || t.eventType === 'turn-end-step-begins')
    expect(JSON.stringify(endStepTrigger)).toContain('forEach')
  })

  it('Start the TARDIS splits inspectLibrary (Surveil 2) from draw + planeswalk into separate effect entries', () => {
    const card = {
      id: 'stt-1',
      name: 'Start the TARDIS',
      type_line: 'Sorcery',
      oracle_text: 'Surveil 2, then draw a card. You may planeswalk. (To surveil 2, look at the top two cards of your library, then put any number of them into your graveyard and the rest on top of your library in any order.)\nJump-start (You may cast this card from your graveyard by discarding a card in addition to paying its other costs. Then exile this card.)',
    }
    const surfaces = getStoredCardSurfaces(card)
    expect(surfaces).not.toBeNull()
    const instructions = surfaces!.spell.instructions
    expect(instructions.length).toBe(2)
    expect(JSON.stringify(instructions[0])).toContain('inspectLibrary')
    expect(JSON.stringify(instructions[1])).toContain('draw')
    expect(JSON.stringify(instructions[1])).toContain('planeswalk')
  })

  it('TARDIS enforces CR 603.4 intervening-if on resolution as well as trigger time', () => {
    const card = {
      id: 'tardis-1',
      name: 'TARDIS',
      type_line: 'Artifact — Vehicle',
      oracle_text: 'Flying\nWhenever this Vehicle attacks, if you control a Time Lord, the next spell you cast this turn has cascade and you may planeswalk.\nCrew 2 (Tap any number of creatures you control with total power 2 or more: This Vehicle becomes an artifact creature until end of turn.)',
    }
    const surfaces = getStoredCardSurfaces(card)
    expect(surfaces).not.toBeNull()
    const atkTrigger = surfaces!.rule.triggeredAbilities[0]
    expect(JSON.stringify(atkTrigger)).toContain('Time Lord')
    expect(JSON.stringify(atkTrigger.instructions)).toContain('Time Lord')
  })

  it('Will of the Planeswalkers cycle uses engine vote step and Path of the Animist uses basic-land', () => {
    const animist = {
      id: 'poa-1',
      name: 'Path of the Animist',
      type_line: 'Sorcery',
      oracle_text: 'Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle.\nWill of the Planeswalkers — Starting with you, each player votes for planeswalk or chaos. If planeswalk gets more votes, planeswalk. If chaos gets more votes or the vote is tied, chaos ensues.',
    }
    const surfaces = getStoredCardSurfaces(animist)
    expect(surfaces).not.toBeNull()
    const json = JSON.stringify(surfaces!.spell)
    expect(json).toContain('"do":"vote"')
    expect(json).toContain('"searchKind":"basic-land"')
  })

  it('Myra the Magnificent enforces MV=X on target and grants a selfVisited copy-cast trigger onto the Attraction', () => {
    const myra = {
      id: 'myra-1',
      name: 'Myra the Magnificent',
      type_line: 'Legendary Creature — Human Performer',
      oracle_text: "Whenever you cast an instant or sorcery spell from your hand, open an Attraction.\n{X}, {T}: Exile target instant or sorcery card with mana value X from your graveyard and choose an Attraction you control that doesn't have a midway counter on it. Put a midway counter on it. For as long as that Attraction is on the battlefield, whenever you visit it, copy the exiled card. You may cast the copy without paying its mana cost.",
    }
    const surfaces = getStoredCardSurfaces(myra)
    expect(surfaces).not.toBeNull()
    expect(JSON.stringify(surfaces)).toContain('"requireManaValueEqualToX":true')

    const bolt = { id: 'bolt-1', name: 'Lightning Bolt', type_line: 'Instant', mana_cost: '{R}', cmc: 1, oracle_text: 'Lightning Bolt deals 3 damage to any target.' }
    const attr: any = { id: 'attr-1', name: 'Information Booth', type_line: 'Artifact — Attraction', attractionLights: [3, 6], ownerSeatId: 0, controllerSeatId: 0 }
    const seat = makeSeat(0, { graveyardCards: [bolt], graveyardCount: 1, battlefieldCards: [attr], battlefieldCount: 1 })
    const turnState: any = { ...createRulesRuntimeState(), turnNumber: 1, activeSeatId: 0 }
    const events: any[] = []

    myraImprintAttraction.execute(
      { seats: [seat], turnState, events, bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'myra-1' } },
      { op: 'myraImprintAttraction', spell: { card: 'bolt-1' }, attraction: { card: 'attr-1' } },
      {},
    )
    expect(seat.exileCards.map((c: any) => c.id)).toEqual(['bolt-1'])
    expect(attr.counters.midway).toBe(1)
    expect(Array.isArray(attr.copiedTriggeredAbilities)).toBe(true)
    expect(attr.copiedTriggeredAbilities.length).toBe(1)
    expect(JSON.stringify(attr.copiedTriggeredAbilities[0])).toContain('offerCast')
    expect(JSON.stringify(attr.copiedTriggeredAbilities[0])).toContain('bolt-1')
  })

  it('Drop Tower Flying expires immediately when any player rolls a 1 via rollDie', () => {
    const bear = { id: 'bear-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', keywords: [], ownerSeatId: 0, controllerSeatId: 0 }
    const s0 = makeSeat(0, { battlefieldCards: [bear], battlefieldCount: 1 })
    const turnState: any = { ...createRulesRuntimeState(), turnNumber: 1, activeSeatId: 0 }
    const events: any[] = []

    modify.execute(
      { seats: [s0], turnState, events, bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'drop-1' } },
      { op: 'modify', objects: { card: 'bear-1' }, addKeywords: ['Flying'], duration: 'untilEndOfTurn', expiresOnAnyRollOne: true },
      {},
    )
    expect(deriveCardCharacteristics(bear, turnState.continuousEffects, [s0], turnState).keywords).toContain('Flying')

    // Force a roll of 1 by stubbing Math.random
    const origRandom = Math.random
    Math.random = () => 0 // produces 1 on d6
    try {
      rollDie.execute(
        { seats: [s0], turnState, events, bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'src-1' } },
        { op: 'rollDie', sides: 6 },
        {},
      )
    } finally {
      Math.random = origRandom
    }
    expect(deriveCardCharacteristics(bear, turnState.continuousEffects, [s0], turnState).keywords).not.toContain('Flying')
  })

  it('Ferris Wheel tracks previously phased-out creatures and excludes them via notPhasedOutBySource', () => {
    const bear = { id: 'bear-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 1, controllerSeatId: 1 }
    const fw = { id: 'fw-1', name: 'Ferris Wheel', type_line: 'Artifact — Attraction', oracle_text: ATTRACTION_METADATA_BY_NAME['Ferris Wheel'].oracle_text, ownerSeatId: 0, controllerSeatId: 0 }
    const s0 = makeSeat(0, { battlefieldCards: [fw], battlefieldCount: 1 })
    const s1 = makeSeat(1, { battlefieldCards: [bear], battlefieldCount: 1 })
    const turnState: any = { ...createRulesRuntimeState(), turnNumber: 1, activeSeatId: 0 }
    const ctx: any = { seats: [s0, s1], turnState, events: [], bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'fw-1' } }

    expect(matchesObject(ctx, bear, s1, { types: ['Creature'], notPhasedOutBySource: true })).toBe(true)
    ferrisWheelPhaseOut.execute(ctx, { op: 'ferrisWheelPhaseOut', objects: { card: 'bear-1' } }, {})
    expect(matchesObject(ctx, bear, s1, { types: ['Creature'], notPhasedOutBySource: true })).toBe(false)
  })

  it('Bounce Chamber filters to lowest toughness, Swinging Ship uses delayedTrigger, Monitor Monitor uses dieRerollPay1OncePerTurn', () => {
    const bc = getStoredCardSurfaces({ name: 'Bounce Chamber', oracle_text: ATTRACTION_METADATA_BY_NAME['Bounce Chamber'].oracle_text })
    expect(JSON.stringify(bc)).toContain('leastToughness')

    const ss = getStoredCardSurfaces({ name: 'Swinging Ship', oracle_text: ATTRACTION_METADATA_BY_NAME['Swinging Ship'].oracle_text })
    expect(JSON.stringify(ss)).toContain('delayedTrigger')
    expect(JSON.stringify(ss)).toContain('extraCombat')

    const mmCardForRule = {
      name: 'Monitor Monitor',
      oracle_text: 'When this creature enters, open an Attraction. (Put the top card of your Attraction deck onto the battlefield.)\nOnce each turn, you may pay {1} to reroll one or more dice you rolled.',
    }
    const mm = getStoredCardSurfaces(mmCardForRule)
    expect(cardHasRule(mmCardForRule, 'dieRerollPay1OncePerTurn')).toBe(true)
    expect(mm!.rule.activatedAbilities ?? []).toHaveLength(0)

    // Verify Monitor Monitor offers a {1} reroll option during rollDie
    const mmCard = {
      id: 'mm-1',
      name: 'Monitor Monitor',
      type_line: 'Creature — Robot Employee',
      oracle_text: 'When this creature enters, open an Attraction. (Put the top card of your Attraction deck onto the battlefield.)\nOnce each turn, you may pay {1} to reroll one or more dice you rolled.',
      ownerSeatId: 0,
      controllerSeatId: 0,
    }
    const s0 = makeSeat(0, { battlefieldCards: [mmCard], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } })
    const turnState: any = { ...createRulesRuntimeState(), turnNumber: 1, activeSeatId: 0 }
    const res: any = rollDie.execute(
      { seats: [s0], turnState, events: [], bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'src-1' } },
      { op: 'rollDie', sides: 6 },
      {},
    )
    expect(res?.decision?.type).toBe('chooseOption')
    expect(res.decision.options.some((o: any) => String(o.value).startsWith('reroll:mm-1:'))).toBe(true)
  })

  it('Down for Repairs, Black Hole, Shahrazad and Sindbad, Scampire, and Make a _____ Splash use proper targets and reveal/discard', () => {
    const dfr = getStoredCardSurfaces({
      name: 'Down for Repairs',
      oracle_text: "Target opponent reveals their hand. You choose a nonland card from it. That player discards that card. Destroy up to one target Attraction that player controls. (It's put into their junkyard.)",
    })
    expect(JSON.stringify(dfr)).toContain('handRevealed')
    expect(dfr!.spell.instructions[0].targets.length).toBe(2)

    const bh = getStoredCardSurfaces({
      name: 'Black Hole',
      oracle_text: "Destroy target creature and up to X other target creatures, where X is the number of Attractions you've visited this turn.",
    })
    expect(JSON.stringify(bh!.spell)).toContain('maxTargetsCount')

    const sns = getStoredCardSurfaces({
      name: 'Shahrazad and Sindbad',
      oracle_text: "Whenever Shahrazad and Sindbad deals combat damage to an opponent, if there haven't been any subgames this match, players play a Magic subgame using their libraries as their decks. Each player who doesn't win the subgame loses half their life, rounded up.\n{T}: Draw a card and reveal it. If it isn't a land card, discard it.",
    })
    expect(JSON.stringify(sns)).toContain('bindDrawn')
    expect(JSON.stringify(sns)).toContain('handCardRevealed')

    const scamp = getStoredCardSurfaces({
      name: 'Scampire',
      oracle_text: 'When Scampire enters, you get {TK}, then you may put a sticker on a creature card in your graveyard.\n{3}{B}: Return target creature card with a sticker on it from your graveyard to the battlefield. That creature gains haste. Exile it at the beginning of the next end step. Activate only as a sorcery.',
    })
    expect(JSON.stringify(scamp)).toContain('"zone":"graveyard"')
    expect(JSON.stringify(scamp)).toContain('"stickered":true')

    const splash = getStoredCardSurfaces({
      name: 'Make a _____ Splash',
      oracle_text: "Flash\nWhen this enchantment enters, you may put a name sticker on it.\nWhenever you put a sticker on this enchantment, tap up to X target creatures, where X is the number of u's in name stickers on this enchantment.",
    })
    const stickTrig = splash!.rule.triggeredAbilities.find((t: any) => t.eventType === 'sticker-placed')
    expect(JSON.stringify(stickTrig)).toContain('maxTargetsCount')
  })
})
