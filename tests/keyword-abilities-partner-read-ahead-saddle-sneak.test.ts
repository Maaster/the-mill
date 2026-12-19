import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  activateKeywordAbility,
  castSpell,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { passPriority } from '../server/combat-rules.mjs'
import {
  arePartnerCommanders,
  getBattlefieldTriggeredAbilities,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
  getCardSpellSummary,
} from '../server/card-rules.mjs'
import { matchesCyclingSearch, resolveLandcycling } from '../server/table/library-actions.mjs'

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    mainDeck: [],
    handCards: [],
    graveyardCards: [],
    exileCards: [],
    battlefieldCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }))
}

function createTurnState(overrides: Record<string, unknown> = {}): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

describe('Partner, Partner with, Read Ahead, Saddle, and Sneak', () => {
  it('recognizes generic and reciprocal named Partner commander pairs', () => {
    expect(arePartnerCommanders(
      { name: 'First', keywords: ['Partner'] },
      { name: 'Second', keywords: ['Partner'] },
    )).toBe(true)
    expect(arePartnerCommanders(
      { name: 'Akiri', keywords: ['Partner with'], oracle_text: 'Partner with Silas Renn (When this creature enters...)' },
      { name: 'Silas Renn', keywords: ['Partner with'], oracle_text: 'Partner with Akiri (When this creature enters...)' },
    )).toBe(true)
    expect(arePartnerCommanders(
      { name: 'First', keywords: ['Partner'] },
      { name: 'Unrelated', keywords: [] },
    )).toBe(false)
  })

  it('lets the target player put the named Partner with card into their hand from their library', () => {
    // PW1: 702.124j, "target player may put <name> into their hand from their library, then shuffle".
    const seats = createSeats()
    const state: any = createTurnState()
    const source = {
      id: 'partner-source',
      name: 'Partner Source',
      scryfall_uri: 'https://scryfall.com/card/test/1/partner-source',
      type_line: 'Legendary Creature — Human',
      keywords: ['Partner with'],
      oracle_text: 'Partner with Partner Friend (When this creature enters the battlefield, target player may search their library for a card named Partner Friend, reveal it, put it into their hand, then shuffle.)',
    }
    const friend = { id: 'partner-friend', name: 'Partner Friend', type_line: 'Creature — Human' }
    seats[0].battlefieldCards.push(source)
    seats[1].mainDeck.push(friend)
    const event = {
      type: 'permanent-entered',
      cardId: source.id,
      seatId: 1,
      scryfallUri: source.scryfall_uri,
    }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(abilities).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered',
      sourceCardId: source.id,
      targetKind: 'player',
    }))
    queueTriggeredAbilities(seats, state, [event], abilities)
    // The controller targets the opponent, who chooses to search.
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: '2' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: 'yes' }).ok).toBe(true)
    expect(seats[1].pendingLandcycling).toMatchObject({
      keyword: 'Partner with',
      searchKind: 'name',
      searchValue: friend.name,
    })
    expect(matchesCyclingSearch(friend, 'name', 'partner friend')).toBe(true)
    expect(resolveLandcycling(seats[1], friend.id)).toMatchObject({ ok: true, found: true })
    expect(seats[1].handCards).toContainEqual(friend)
    expect(seats[0].handCards).toEqual([])
  })

  it("shuffles the target player's library when they decline the Partner with search", () => {
    const seats = createSeats()
    const state: any = createTurnState()
    const source = {
      id: 'partner-source',
      name: 'Partner Source',
      scryfall_uri: 'https://scryfall.com/card/test/1/partner-source',
      type_line: 'Legendary Creature — Human',
      keywords: ['Partner with'],
      oracle_text: 'Partner with Partner Friend (When this creature enters the battlefield, target player may search their library for a card named Partner Friend, reveal it, put it into their hand, then shuffle.)',
    }
    const friend = { id: 'partner-friend', name: 'Partner Friend', type_line: 'Creature — Human' }
    seats[0].battlefieldCards.push(source)
    seats[0].mainDeck.push(friend)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1, scryfallUri: source.scryfall_uri }
    queueTriggeredAbilities(seats, state, [event], flatBattlefieldTriggers(seats, [event], state))
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: '1' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'no' }).ok).toBe(true)
    expect(seats[0].pendingLandcycling).toBeUndefined()
    expect(seats[0].handCards).toEqual([])
    expect(seats[0].mainDeck).toEqual([friend])
    expect(state.stack).toEqual([])
  })

  it('chooses Read Ahead starting lore counters and resolves that chapter', () => {
    const seats = createSeats()
    const state = createTurnState()
    const uri = 'https://scryfall.com/card/test/2/read-ahead-saga'
    const cardName = 'Read Ahead Saga'
    const saga = {
      id: 'read-ahead-saga',
      name: cardName,
      scryfall_uri: uri,
      type_line: 'Enchantment — Saga',
      keywords: ['Read Ahead'],
      oracle_text: 'I — First chapter.\nII — Second chapter.\nIII — Final chapter.',
      ownerSeatId: 1,
    }
    seats[0].handCards.push(saga)

    try {
      expect(getCardSpellSummary(saga)).toMatchObject({
        readAhead: true,
        readAheadFinalChapter: 3,
      })
      expect(castSpell(seats, state, 1, saga.id, getCardSpellDefinition(saga), {}, [], {
        readAheadChapter: 2,
      }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      const permanent = seats[0].battlefieldCards.find((card) => card.id === saga.id)
      expect(permanent?.loreCounters).toBe(2)
      expect(state.stack).toHaveLength(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].lifeTotal).toBe(23)
    } finally {
    }
  })

  it('saddles a Mount by tapping other creatures with sufficient total power', () => {
    const seats = createSeats()
    const state = createTurnState()
    const mount: any = {
      id: 'mount',
      name: 'Saddle Test Mount',
      type_line: 'Creature — Mount',
      keywords: ['Saddle'],
      keywordValues: { Saddle: 3 },
      power: '4',
      toughness: '4',
      rotation: 0,
    }
    const rider = {
      id: 'rider',
      name: 'Rider',
      type_line: 'Creature — Human',
      power: '3',
      toughness: '2',
      rotation: 0,
    }
    seats[0].battlefieldCards.push(mount, rider)

    expect(getCardKeywordAbilitySummary(mount, seats)?.saddle?.amount).toBe(3)
    expect(activateKeywordAbility(seats, state, 1, mount.id, 'saddle', undefined, [], [rider.id]).ok)
      .toBe(true)
    expect(rider.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(mount.saddledTurnNumber).toBe(state.turnNumber)
  })

  it('pays Sneak only while controlling an unblocked attacking creature', () => {
    const seats = createSeats()
    const combatState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
      blockers: [],
    })
    const sneakCard = {
      id: 'sneak-spell',
      name: 'Sneak Spell',
      type_line: 'Sorcery',
      keywords: ['Sneak'],
      ownerSeatId: 1,
    }
    seats[0].handCards.push(sneakCard)
    seats[0].battlefieldCards.push({
      id: 'attacker',
      name: 'Attacker',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      ownerSeatId: 1,
    })
    const definition = {
      speed: 'sorcery',
      manaCost: { generic: 3 },
      sneakCost: { generic: 0 },
      instructions: [],
    }

    const firstPass = passPriority(seats, combatState, 1)
    expect(firstPass.ok).toBe(true)
    const finalized = passPriority(seats, firstPass.turnState, 2)
    expect(finalized.ok).toBe(true)
    expect(finalized.turnState.unblockedAttackerSeatIdsThisTurn).toContain(1)
    // ED6: 702.190a: Sneak is paid during the declare blockers step by returning
    // an unblocked attacker you control to its owner's hand; not after combat.
    const state = {
      ...finalized.turnState,
      step: 'declareBlockers',
      blockersFinalized: true,
      activeSeatId: 1,
      prioritySeatId: 1,
      stack: [],
    }
    expect(castSpell(seats, { ...state, step: 'postcombatMain' }, 1, sneakCard.id, definition, {}, [],
      { sneak: true, sneakReturnCardId: 'attacker' })).toMatchObject({ ok: false })
    expect(castSpell(seats, state, 1, sneakCard.id, definition, {}, [], { sneak: true }).ok).toBe(false)
    expect(castSpell(seats, state, 1, sneakCard.id, definition, {}, [], { sneak: true, sneakReturnCardId: 'attacker' }).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain('attacker')
    expect(seats[0].battlefieldCards).toHaveLength(0)

    const blockedSeats = createSeats()
    const blockedCombatState = createTurnState({
      step: 'declareBlockers',
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
      blockers: [{ attackerId: 'attacker', cardId: 'blocker' }],
    })
    blockedSeats[0].handCards.push(sneakCard)
    blockedSeats[0].battlefieldCards.push({
      id: 'attacker',
      name: 'Attacker',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      ownerSeatId: 1,
    })
    blockedSeats[1].battlefieldCards.push({
      id: 'blocker',
      name: 'Blocker',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      ownerSeatId: 2,
    })
    const blockedFirstPass = passPriority(blockedSeats, blockedCombatState, 1)
    expect(blockedFirstPass.ok).toBe(true)
    const blockedFinalized = passPriority(blockedSeats, blockedFirstPass.turnState, 2)
    expect(blockedFinalized.ok).toBe(true)
    expect(blockedFinalized.turnState.unblockedAttackerSeatIdsThisTurn ?? []).not.toContain(1)
    const blockedState = {
      ...blockedFinalized.turnState,
      step: 'postcombatMain',
      activeSeatId: 1,
      prioritySeatId: 1,
      stack: [],
    }
    expect(castSpell(blockedSeats, blockedState, 1, sneakCard.id, definition, {}, [], { sneak: true }))
      .toMatchObject({ ok: false })
    // A blocked attacker can't be returned for Sneak.
    expect(castSpell(blockedSeats, { ...blockedState, step: 'declareBlockers', blockersFinalized: true }, 1, sneakCard.id,
      definition, {}, [], { sneak: true, sneakReturnCardId: 'attacker' })).toMatchObject({ ok: false })
  })
})
