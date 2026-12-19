import { describe, expect, it } from 'vitest'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { getCardKeywordAbilitySummary } from '../server/card-rules.mjs'
import { activateKeywordAbility, resolveTopOfStack } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }))
}

function createTurnState(overrides = {}): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'upkeep',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

describe('Forecast and Phasing', () => {
  it('activates a structured Forecast ability from hand, keeps the card there, and resolves its effect', () => {
    const seats = createSeats()
    const card: any = {
      id: 'steeling-stance',
      ownerSeatId: 1,
      name: 'Steeling Stance',
      type_line: 'Instant',
      keywords: ['Forecast'],
      keywordCosts: { Forecast: { white: 1 } },
    }
    const target = {
      id: 'target-creature',
      ownerSeatId: 2,
      name: 'Target Creature',
      type_line: 'Creature — Test',
      power: '2',
      toughness: '2',
      rotation: 0,
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters.white = 1
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    expect(getCardKeywordAbilitySummary(card, seats)?.forecast).toMatchObject({
      sourceZone: 'hand',
      targetKind: 'creature',
    })
    const activation = activateKeywordAbility(seats, state, 1, card.id, 'forecast', target.id)
    expect(activation).toMatchObject({ ok: true })
    expect(seats[0].handCards).toContain(card)
    expect(card.forecastUsedTurnNumber).toBe(1)
    expect(state.stack[0].cardSnapshot.name).toBe(card.name)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state)).toMatchObject({
      power: 3,
      toughness: 3,
    })
    expect(activateKeywordAbility(seats, state, 1, card.id, 'forecast', target.id).ok).toBe(false)
  })

  it('resolves Forecast tapping effects and creates its defined token without moving the source', () => {
    const seats = createSeats()
    const tappingCard = {
      id: 'plumes-of-peace',
      ownerSeatId: 1,
      name: 'Plumes of Peace',
      type_line: 'Enchantment — Aura',
      keywords: ['Forecast'],
      keywordCosts: { Forecast: { white: 1, blue: 1 } },
    }
    const tokenCard = {
      id: 'pride-of-the-clouds',
      ownerSeatId: 1,
      name: 'Pride of the Clouds',
      type_line: 'Creature — Cat',
      keywords: ['Forecast'],
      keywordCosts: { Forecast: { generic: 2, white: 1, blue: 1 } },
      tokens: [{
        id: 'bird-token',
        name: 'Bird',
        type_line: 'Token Creature — Bird',
        scryfall_uri: 'https://example.test/bird-token',
        imageUrl: '/bird.webp',
        power: '1',
        toughness: '1',
        keywords: ['Flying'],
      }],
    }
    const target = {
      id: 'tapped-target',
      ownerSeatId: 2,
      name: 'Target Creature',
      type_line: 'Creature — Test',
      power: '2',
      toughness: '2',
      rotation: 0,
    }
    seats[0].handCards.push(tappingCard, tokenCard)
    seats[0].manaCounters = { white: 3, blue: 3, black: 0, red: 0, green: 0, colorless: 0 }
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    const activation = activateKeywordAbility(seats, state, 1, tappingCard.id, 'forecast', target.id)
    expect(activation).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.rotation).toBe(90)

    expect(activateKeywordAbility(seats, state, 1, tokenCard.id, 'forecast').ok).toBe(true)
    expect(seats[0].handCards).toContain(tokenCard)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Bird',
      type_line: 'Token Creature — Bird',
      keywords: ['Flying'],
    }))
  })

  it('only allows Forecast during the active player upkeep', () => {
    const seats = createSeats()
    const card: any = {
      id: 'spirit-en-dal',
      ownerSeatId: 1,
      name: 'Spirit en-Dal',
      type_line: 'Creature — Spirit',
      keywords: ['Forecast'],
      keywordCosts: { Forecast: { generic: 1, white: 1 } },
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }

    expect(activateKeywordAbility(
      seats,
      createTurnState({ step: 'precombatMain' }),
      1,
      card.id,
      'forecast',
    ).ok).toBe(false)
    expect(activateKeywordAbility(
      seats,
      createTurnState({ activeSeatId: 2, prioritySeatId: 1 }),
      1,
      card.id,
      'forecast',
    ).ok).toBe(false)
  })

  it('requires Piercing Rays to target an untapped creature', () => {
    const seats = createSeats()
    const card: any = {
      id: 'piercing-rays',
      ownerSeatId: 1,
      name: 'Piercing Rays',
      type_line: 'Sorcery',
      keywords: ['Forecast'],
      keywordCosts: { Forecast: { generic: 2, white: 1 } },
    }
    const target = {
      id: 'tapped-creature',
      ownerSeatId: 2,
      name: 'Tapped Creature',
      type_line: 'Creature — Test',
      power: '2',
      toughness: '2',
      rotation: 90,
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    seats[1].battlefieldCards.push(target)

    expect(activateKeywordAbility(
      seats,
      createTurnState(),
      1,
      card.id,
      'forecast',
      target.id,
    )).toMatchObject({ ok: false, error: 'Forecast requires an untapped creature target.' })
    expect(seats[0].manaCounters).toMatchObject({ white: 1, colorless: 2 })
  })

  it('phases out permanents and attachments before untapping, then phases them in tapped on the controller’s next untap', () => {
    const seats = createSeats()
    const phasedPermanent = {
      id: 'phasing-permanent',
      ownerSeatId: 2,
      name: 'Phasing Permanent',
      type_line: 'Creature — Illusion',
      keywords: ['Phasing'],
      rotation: 90,
    }
    const attachedAura = {
      id: 'attached-aura',
      ownerSeatId: 1,
      name: 'Attached Aura',
      type_line: 'Enchantment — Aura',
      attachedToCardId: phasedPermanent.id,
      rotation: 90,
    }
    seats[1].battlefieldCards.push(phasedPermanent)
    seats[0].battlefieldCards.push(attachedAura)
    const firstCleanup = advanceCombatStep(seats, createTurnState({ step: 'cleanup' }))

    expect(firstCleanup.turnState).toMatchObject({ activeSeatId: 2, step: 'untap' })
    expect(seats[1].battlefieldCards).not.toContain(phasedPermanent)
    expect(seats[0].battlefieldCards).not.toContain(attachedAura)
    expect(seats[1].phasedOutPermanentGroups[0].cards.map((entry) => entry.card.id))
      .toEqual([phasedPermanent.id, attachedAura.id])

    advanceCombatStep(seats, createTurnState({ turnNumber: 2, activeSeatId: 2, step: 'cleanup' }))
    const nextControllerUntap = advanceCombatStep(
      seats,
      createTurnState({ turnNumber: 3, activeSeatId: 1, step: 'cleanup' }),
    )

    expect(nextControllerUntap.turnState).toMatchObject({ activeSeatId: 2, step: 'untap' })
    expect(seats[1].battlefieldCards).toContain(phasedPermanent)
    expect(seats[0].battlefieldCards).toContain(attachedAura)
    expect(phasedPermanent.rotation).toBe(90)
    expect(attachedAura.rotation).toBe(90)
    expect(seats[1].phasedOutPermanentGroups).toHaveLength(0)
  })
})
