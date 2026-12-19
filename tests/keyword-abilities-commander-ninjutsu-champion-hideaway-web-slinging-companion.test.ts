import { describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { moveCardToHand } from '../server/table/card-movement.mjs'
import {
  activateKeywordAbility,
  castCompanion,
  castSpell,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    handCards: [],
    mainDeck: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    commanderCard: null,
    companionCard: null,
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
    attackers: [],
    blockers: [],
    ...overrides,
  }
}

describe('Commander ninjutsu, Champion, Hideaway, Web-slinging, and Companion', () => {
  it('activates Commander ninjutsu from the command zone and puts the commander attacking', () => {
    const seats = createSeats()
    const state = createTurnState({
      step: 'declareBlockers',
      attackersFinalized: true,
      blockersFinalized: true,
      attackers: [{ cardId: 'unblocked-attacker', defenderSeatId: 2 }],
    })
    const commander = {
      id: 'commander-ninja',
      ownerSeatId: 1,
      name: 'Commander Ninja',
      type_line: 'Legendary Creature — Human Ninja',
      keywords: ['Commander ninjutsu'],
      keywordCosts: { 'Commander ninjutsu': { generic: 1, blue: 1 } },
      power: '3',
      toughness: '2',
    }
    const attacker = {
      id: 'unblocked-attacker',
      ownerSeatId: 1,
      name: 'Attacker',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      x: 25,
      y: 40,
    }
    seats[0].commanderCard = commander
    seats[0].battlefieldCards.push(attacker)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1

    expect(activateKeywordAbility(
      seats, state, 1, commander.id, 'commanderNinjutsu', attacker.id,
    ).ok).toBe(true)
    expect(seats[0].commanderCard).toBe(commander)
    expect(seats[0].handCards).toContain(attacker)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].commanderCard).toBeNull()
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      id: commander.id,
      rotation: 90,
    })
    expect(state.attackers).toContainEqual({ cardId: commander.id, defenderSeatId: 2 })
  })

  it('exiles a matching creature for Champion and returns it when the champion leaves', () => {
    const seats = createSeats()
    const state = createTurnState()
    const champion: any = {
      id: 'champion',
      ownerSeatId: 1,
      name: 'Elf Champion',
      type_line: 'Creature — Elf Warrior',
      keywords: ['Champion'],
      oracle_text: 'Champion an Elf',
      scryfall_uri: 'https://example.invalid/champion',
      power: '3',
      toughness: '3',
    }
    const elf = {
      id: 'elf',
      ownerSeatId: 1,
      name: 'Another Elf',
      type_line: 'Creature — Elf Druid',
      power: '1',
      toughness: '1',
    }
    const otherElf = { id: 'other-elf', ownerSeatId: 1, name: 'Other Elf', type_line: 'Creature — Elf', power: '1', toughness: '1' }
    seats[0].battlefieldCards.push(champion, elf, otherElf)
    const event = { type: 'permanent-entered', cardId: champion.id, seatId: 1, scryfallUri: champion.scryfall_uri }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))

    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseObjects',
      options: [expect.objectContaining({ id: elf.id }), expect.objectContaining({ id: otherElf.id })] } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: elf.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].exileCards[0]).toMatchObject({ id: elf.id, championedByCardId: champion.id })
    expect(champion.championedCardId).toBe(elf.id)

    expect(moveCardToHand(seats, { id: champion.id, targetSeatId: 1 }).ok).toBe(true)
    expect(seats[0].exileCards).toHaveLength(0)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: elf.id }))
  })

  it('exiles one of the top Hideaway cards face down and bottoms the rest', () => {
    const seats = createSeats()
    const state = createTurnState()
    const hideaway: any = {
      id: 'hideaway',
      ownerSeatId: 1,
      name: 'Hidden Vault',
      type_line: 'Land',
      keywords: ['Hideaway'],
      keywordValues: { Hideaway: 2 },
      scryfall_uri: 'https://example.invalid/hideaway',
    }
    const bottom = { id: 'bottom', name: 'Bottom Card', type_line: 'Sorcery' }
    const first = { id: 'first', name: 'First Card', type_line: 'Instant' }
    const selected = { id: 'selected', name: 'Secret Card', type_line: 'Sorcery' }
    seats[0].battlefieldCards.push(hideaway)
    seats[0].mainDeck.push(bottom, first, selected)
    const event = { type: 'permanent-entered', cardId: hideaway.id, seatId: 1, scryfallUri: hideaway.scryfall_uri }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))

    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption',
      options: [expect.objectContaining({ value: selected.id }), expect.objectContaining({ value: first.id })] } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: selected.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({
      id: selected.id,
      isHideawayFaceDown: true,
      hideawaySourceCardId: hideaway.id,
    }))
    expect(seats[0].mainDeck).toHaveLength(2)
    expect(seats[0].mainDeck.map((card) => card.id)).toContain(first.id)
    expect(seats[0].mainDeck.map((card) => card.id)).toContain(bottom.id)
    expect(hideaway.hideawayCardId).toBe(selected.id)
  })

  it('casts for Web-slinging only after an opponent has been dealt damage', () => {
    const seats = createSeats()
    const state = createTurnState({ damagedSeatIdsThisTurn: [2] })
    const spell = {
      id: 'web-slinging-spell',
      ownerSeatId: 1,
      name: 'Web-slinging Spell',
      type_line: 'Instant',
      keywords: ['Web-slinging'],
      keywordCosts: { 'Web-slinging': { generic: 1, blue: 1 } },
    }
    seats[0].handCards.push(spell)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1

    const result = castSpell(
      seats,
      state,
      1,
      spell.id,
      {
        speed: 'instant',
        manaCost: { generic: 5, blue: 1 },
        webSlingingCost: { generic: 1, blue: 1 },
        instructions: [],
      },
      {},
      [],
      { webSlinging: true },
    )
    expect(result.ok).toBe(true)
    expect(seats[0].manaCounters.blue).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(0)

    const blockedState = createTurnState()
    const noDamageSpell = { ...spell, id: 'web-slinging-no-damage' }
    seats[0].handCards.push(noDamageSpell)
    expect(castSpell(
      seats,
      blockedState,
      1,
      noDamageSpell.id,
      {
        speed: 'instant',
        manaCost: { generic: 5, blue: 1 },
        webSlingingCost: { generic: 1, blue: 1 },
        instructions: [],
      },
      {},
      [],
      { webSlinging: true },
    )).toMatchObject({ ok: false })
  })

  it('pays three mana to put a Companion into hand only once per game', () => {
    const seats = createSeats()
    const state = createTurnState()
    const companion = {
      id: 'companion',
      ownerSeatId: 1,
      name: 'Companion Creature',
      type_line: 'Creature — Cat',
      keywords: ['Companion'],
    }
    seats[0].companionCard = companion
    seats[0].manaCounters.colorless = 3

    expect(castCompanion(seats, state, 1)).toMatchObject({ ok: true, cardName: companion.name })
    expect(seats[0].companionCard).toBeNull()
    expect(seats[0].handCards).toContain(companion)
    expect(seats[0].companionHasBeenCast).toBe(true)
    expect(castCompanion(seats, state, 1)).toMatchObject({ ok: false })
  })
})
