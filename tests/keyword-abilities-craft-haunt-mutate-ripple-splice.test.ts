import { describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import {
  activateKeywordAbility,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { castSpell } from '../server/rules-casting.mjs'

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

describe('Craft, Haunt, Mutate, Ripple, and Splice', () => {
  it('exiles an eligible Craft material as a cost and transforms on resolution', () => {
    const seats = createSeats()
    const state = createTurnState()
    const crafted: any = {
      id: 'crafted',
      ownerSeatId: 1,
      name: 'Crafted Relic',
      type_line: 'Artifact',
      keywords: ['Craft'],
      keywordCosts: {
        Craft: { generic: 1, white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
      },
      oracle_text: 'Craft with an artifact {1}{U}',
      card_faces: [
        { name: 'Relic', type_line: 'Artifact', oracle_text: 'Craft with an artifact {1}{U}' },
        { name: 'Awakened Relic', type_line: 'Artifact Creature — Construct', power: '4', toughness: '4' },
      ],
      backImageUrl: 'back.webp',
    }
    const material = {
      id: 'material',
      ownerSeatId: 1,
      name: 'Artifact Material',
      type_line: 'Artifact',
    }
    seats[0].battlefieldCards.push(crafted, material)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1

    const activation = activateKeywordAbility(
      seats,
      state,
      1,
      crafted.id,
      'craft',
      undefined,
      [],
      [],
      undefined,
      [material.id],
    )

    expect(activation.ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toEqual([crafted.id])
    expect(seats[0].exileCards.map((card) => card.id)).toContain(material.id)
    expect(seats[0].manaCounters.blue).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(crafted.isTransformed).toBe(true)
  })

  it('casts Mutate for its alternate cost and merges the card over a non-Human creature', () => {
    const seats = createSeats()
    const state = createTurnState()
    const mutant = {
      id: 'mutant',
      ownerSeatId: 1,
      name: 'Mutant Beast',
      type_line: 'Creature — Beast',
      keywords: ['Mutate'],
      keywordCosts: {
        Mutate: { generic: 1, white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 },
      },
      mana_cost: '{2}{G}',
      power: '4',
      toughness: '4',
      colors: ['G'],
    }
    const target = {
      id: 'mutate-target',
      ownerSeatId: 1,
      name: 'Target Beast',
      type_line: 'Creature — Beast',
      power: '2',
      toughness: '2',
      keywords: [],
      colors: ['G'],
    }
    seats[0].handCards.push(mutant)
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 1

    const cast = castSpell(
      seats,
      state,
      1,
      mutant.id,
      getCardSpellDefinition(mutant),
      { targetCardId: target.id },
      [],
      { mutate: true, mutateTop: true },
    )

    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters.green).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(target).toMatchObject({
      name: mutant.name,
      power: mutant.power,
      toughness: mutant.toughness,
      mutateStack: [
        expect.objectContaining({ id: 'mutate-target' }),
        expect.objectContaining({ id: 'mutant' }),
      ],
    })
  })

  it('lets an opponent contribute generic mana to an Assist spell', () => {
    const seats = createSeats()
    const state = createTurnState()
    const spell = {
      id: 'assist-spell',
      ownerSeatId: 1,
      name: 'Assisted Spell',
      type_line: 'Instant',
      keywords: ['Assist'],
      mana_cost: '{2}{R}',
    }
    seats[0].handCards.push(spell)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 1
    seats[1].manaCounters.blue = 1

    const response = castSpell(
      seats,
      state,
      1,
      spell.id,
      { speed: 'instant', manaCost: { red: 1, generic: 2 }, instructions: [] },
      {},
      [],
      { assistPayments: [{ seatId: 2, amount: 1 }] },
    )

    expect(response.ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
    expect(seats[1].manaCounters.blue).toBe(0)
  })

  it('exiles a creature with Haunt attached to a chosen creature when it dies', () => {
    const seats = createSeats()
    const state = createTurnState()
    const haunted = {
      id: 'haunt-source',
      ownerSeatId: 1,
      name: 'Haunting Spirit',
      type_line: 'Creature — Spirit',
      keywords: ['Haunt'],
      scryfall_uri: 'https://example.invalid/haunting-spirit',
    }
    const target = {
      id: 'haunt-target',
      ownerSeatId: 1,
      name: 'Haunted Creature',
      type_line: 'Creature — Human',
    }
    seats[0].graveyardCards.push(haunted)
    seats[0].battlefieldCards.push(target, { id: 'other-creature', ownerSeatId: 1, name: 'Other', type_line: 'Creature — Elf' })
    const event = {
      type: 'creature-died',
      cardId: haunted.id,
      seatId: 1,
      name: haunted.name,
      typeLine: haunted.type_line,
      keywords: haunted.keywords,
    }
    queueTriggeredAbilities(
      seats,
      state,
      [event],
      getBattlefieldTriggeredAbilities(seats, [event], state),
    )

    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseObjects' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({
      id: haunted.id,
      hauntsCardId: target.id,
    }))
  })

  it('reveals the configured number of cards and offers a same-name Ripple card for free', () => {
    const seats = createSeats()
    const state = createTurnState({ step: 'precombatMain' })
    const source = {
      id: 'ripple-source',
      ownerSeatId: 1,
      name: 'Shock',
      type_line: 'Instant',
      keywords: ['Ripple'],
      keywordValues: { Ripple: 3 },
      mana_cost: '{R}',
      oracle_text: 'Ripple 3',
    }
    const match = {
      id: 'ripple-match-1',
      ownerSeatId: 1,
      name: 'Shock',
      type_line: 'Instant',
      mana_cost: '{R}',
      cmc: 1,
    }
    const secondMatch = {
      ...match,
      id: 'ripple-match-2',
    }
    const other = { id: 'ripple-other', ownerSeatId: 1, name: 'Other', type_line: 'Sorcery', cmc: 1 }
    seats[0].handCards.push(source)
    seats[0].mainDeck.push(other, match, secondMatch)
    seats[0].manaCounters.red = 1

    expect(castSpell(
      seats,
      state,
      1,
      source.id,
      getCardSpellDefinition(source),
      { targetSeatId: 2 },
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    // KT2: the reveal is optional (702.60a).
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(seats[0].pendingCascade).toMatchObject({
      card: { id: match.id },
      keywordCascade: true,
      keywordRipple: true,
      exiledCount: 3,
    })
    const rippleCast = castSpell(
      seats,
      state,
      1,
      match.id,
      getCardSpellDefinition(match),
      { targetSeatId: 2 },
      [],
      { sourceZone: 'cascade' },
    )
    expect(rippleCast.error).toBeUndefined()
    expect(seats[0].pendingCascade?.card.id).toBe(secondMatch.id)
    const secondRippleCast = castSpell(
      seats,
      state,
      1,
      secondMatch.id,
      getCardSpellDefinition(secondMatch),
      { targetSeatId: 2 },
      [],
      { sourceZone: 'cascade' },
    )
    expect(secondRippleCast.ok).toBe(true)
    expect(seats[0].pendingCascade).toBeNull()
    expect(seats[0].mainDeck.map((card) => card.id)).toContain(other.id)
  })

  it('adds a Splice card effect to an Arcane spell and leaves the Splice card in hand', () => {
    const seats = createSeats()
    const state = createTurnState()
    const arcaneSpell = {
      id: 'arcane-spell',
      ownerSeatId: 1,
      name: 'Shock',
      type_line: 'Instant — Arcane',
      mana_cost: '{R}',
    }
    const spliceCard = {
      id: 'splice-card',
      ownerSeatId: 1,
      name: 'Shock',
      type_line: 'Instant — Arcane',
      keywords: ['Splice onto Arcane'],
      keywordCosts: {
        'Splice onto Arcane': {
          generic: 1,
          white: 0,
          blue: 0,
          black: 0,
          red: 0,
          green: 0,
          colorless: 0,
        },
      },
    }
    seats[0].handCards.push(arcaneSpell, spliceCard)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 1

    const response = castSpell(
      seats,
      state,
      1,
      arcaneSpell.id,
      getCardSpellDefinition(arcaneSpell),
      { targetSeatId: 2 },
      [],
      { spliceCardIds: [spliceCard.id] },
    )

    expect(response.ok).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toContain(spliceCard.id)
    expect(seats[0].manaCounters.red).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(16)
  })
})
