import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { getCardActivatedAbilityDefinition, getCardRuleDefinition,
  getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, cycleCard, queueTriggeredAbilities,
  resolveMadness } from '../server/rules-stack.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'

describe('Artifact draw/hand follow-up batch 2', () => {
  it('implements Entropic Battlecruiser Station, charge thresholds, discard drain, and attack discards', () => {
    const battlecruiser = {
      id: 'entropic-battlecruiser', name: 'Entropic Battlecruiser',
      type_line: 'Artifact — Spacecraft', mana_cost: '{3}{B}', cmc: 4, colors: ['B'],
      keywords: ['Station'], keywordValues: {}, keywordCosts: {}, produced_mana: [], chargeCounters: 0,
      oracle_text: 'Station (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It\'s an artifact creature at 8+.)\n'
        + '1+ | Whenever an opponent discards a card, they lose 3 life.\n'
        + '8+ | Flying, deathtouch\n'
        + 'Whenever this Spacecraft attacks, each opponent discards a card. Each opponent who can\'t loses 3 life.',
      card_faces: [], rotation: 0,
    }
    const stationCreature = { id: 'station-creature', name: 'Station creature',
      type_line: 'Creature — Giant', power: 8, toughness: 8, colors: ['G'], rotation: 0 }
    const discardedCard = { id: 'opponent-discard', name: 'Discarded Card', type_line: 'Sorcery' }
    const seats: any = [
      { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [], handCards: [], graveyardCards: [],
        exileCards: [], battlefieldCards: [battlecruiser, stationCreature], manaCounters: {} },
      { id: 2, resumeToken: 'two', lifeTotal: 40, mainDeck: [], handCards: [discardedCard],
        graveyardCards: [], exileCards: [], battlefieldCards: [], manaCounters: {} },
      { id: 3, resumeToken: 'three', lifeTotal: 40, mainDeck: [], handCards: [],
        graveyardCards: [], exileCards: [], battlefieldCards: [], manaCounters: {} },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const station = activateKeywordAbility(seats, state, 1, battlecruiser.id, 'station', stationCreature.id)
    expect(station.ok, station.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(battlecruiser.chargeCounters).toBe(8)
    const characteristics = deriveCardCharacteristics(battlecruiser, state.continuousEffects, seats, state)
    expect(characteristics.typeLine).toMatch(/Creature/)
    expect(characteristics.keywords).toEqual(expect.arrayContaining(['Flying', 'Deathtouch']))

    const discardEvent = { type: 'card-discarded', seatId: 2, cardId: discardedCard.id }
    const discardTriggers = getBattlefieldTriggeredAbilities(seats, [discardEvent], state)
    expect(queueTriggeredAbilities(seats, state, [discardEvent], discardTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(37)

    const attackEvent = { type: 'creature-attacks', seatId: 1, cardId: battlecruiser.id }
    const attackTriggers = getBattlefieldTriggeredAbilities(seats, [attackEvent], state)
    expect(queueTriggeredAbilities(seats, state, [attackEvent], attackTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    const discardChoice = resolvePendingKeywordChoice(seats, state, 2, { value: discardedCard.id })
    expect(discardChoice.ok, discardChoice.error).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: discardedCard.id }))
    expect(seats[2].lifeTotal).toBe(37)
  })

  it('implements Pumpkin Bombs discard, draw, fuse, opponent damage, and control transfer', () => {
    const pumpkinBombs = {
      id: 'pumpkin-bombs', name: 'Pumpkin Bombs', type_line: 'Artifact', mana_cost: '{1}{R}',
      cmc: 2, colors: ['R'], keywords: [], produced_mana: [],
      oracle_text: '{T}, Discard two cards: Draw three cards, then put a fuse counter on this artifact. It deals damage equal to the number of fuse counters on it to target opponent. They gain control of this artifact.',
      card_faces: [], rotation: 0,
    }
    const firstDiscard = { id: 'discard-one', name: 'First discard', type_line: 'Sorcery', keywords: ['Madness'] }
    const secondDiscard = { id: 'discard-two', name: 'Second discard', type_line: 'Instant', keywords: ['Madness'] }
    const seats: any = [
      { id: 1, resumeToken: 'one', lifeTotal: 40,
        mainDeck: [{ id: 'draw-one' }, { id: 'draw-two' }, { id: 'draw-three' }],
        handCards: [firstDiscard, secondDiscard], graveyardCards: [], exileCards: [],
        battlefieldCards: [pumpkinBombs], manaCounters: {} },
      { id: 2, resumeToken: 'two', lifeTotal: 40, mainDeck: [], handCards: [],
        graveyardCards: [], exileCards: [], battlefieldCards: [], manaCounters: {} },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const ability = getCardActivatedAbilityDefinition(pumpkinBombs)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({ tapCost: true, discardCostCount: 2,
      targetKind: 'player', targetController: 'opponent' })
    const activation = activateLandAbility(seats, state, 1, pumpkinBombs.id, 0,
      undefined, undefined, 2, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [firstDiscard.id, secondDiscard.id])
    expect(activation.ok, activation.error).toBe(true)
    expect(pumpkinBombs.rotation).toBe(90)
    expect(seats[0].exileCards.map((card) => card.id)).toEqual(
      expect.arrayContaining([firstDiscard.id, secondDiscard.id]))
    expect(state.stack.filter((item: any) => item.madnessTrigger === true)).toHaveLength(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingMadness?.card).toEqual(secondDiscard)
    expect(resolveMadness(seats[0], 'graveyard').ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingMadness?.card).toEqual(firstDiscard)
    expect(resolveMadness(seats[0], 'graveyard').ok).toBe(true)
    expect(seats[0].pendingMadness).toBeNull()
    expect(seats[0].graveyardCards.map((card) => card.id)).toEqual(
      expect.arrayContaining([firstDiscard.id, secondDiscard.id]))
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok, resolution.error).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toEqual(
      expect.arrayContaining(['draw-one', 'draw-two', 'draw-three']))
    expect(getCounterAmount(pumpkinBombs, 'fuse')).toBe(1)
    expect(seats[1].lifeTotal).toBe(39)
    expect(seats[0].battlefieldCards).not.toContain(pumpkinBombs)
    expect(seats[1].battlefieldCards).toContain(pumpkinBombs)
  })

  it('casts Runaway Boulder with flash outside its controller’s main phase and resolves its six-damage ETB', () => {
    const boulder = {
      id: 'runaway-boulder', name: 'Runaway Boulder', type_line: 'Artifact — Spacecraft',
      mana_cost: '{6}', cmc: 6, colors: [], keywords: ['Flash', 'Cycling'], keywordValues: { Cycling: 2 },
      keywordCosts: { Cycling: { generic: 2, white: 0, blue: 0, black: 0,
        red: 0, green: 0, colorless: 0 } }, produced_mana: [],
      oracle_text: 'Flash\nWhen this artifact enters, it deals 6 damage to target creature an opponent controls.\nCycling {2} ({2}, Discard this card: Draw a card.)',
      card_faces: [], ownerSeatId: 1,
    }
    const creature = { id: 'opponent-creature', name: 'Big Bear', type_line: 'Creature — Bear',
      colors: ['G'], power: 6, toughness: 6, damageMarked: 0 }
    const seats: any = [
      { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [], handCards: [boulder],
        graveyardCards: [], exileCards: [], battlefieldCards: [], manaCounters: { colorless: 6 } },
      { id: 2, resumeToken: 'two', lifeTotal: 40, mainDeck: [], handCards: [],
        graveyardCards: [], exileCards: [], battlefieldCards: [creature], manaCounters: {} },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 2, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(getCardRuleDefinition(boulder)?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered', targetKind: 'creature', targetController: 'opponent',
      instructions: [legacy({ type: 'dealDamage', amount: 6, targetCardId: 'targetCard', sourceCardId: 'sourceCard' })],
    }))
    const cast = castSpell(seats, state, 1, boulder.id, {
      speed: 'sorcery', permanentType: 'artifact', manaCost: { generic: 6 }, instructions: [],
    })
    expect(cast.ok, cast.error).toBe(true)
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok, resolution.error).toBe(true)
    const entered = { type: 'permanent-entered', cardId: boulder.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [entered], state)
    expect(queueTriggeredAbilities(seats, state, [entered], triggers)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    const targetChoice = resolvePendingKeywordChoice(seats, state, 1, { value: creature.id })
    expect(targetChoice.ok, targetChoice.error).toBe(true)
    const damageResolution = resolveTopOfStack(seats, state)
    expect(damageResolution.ok, damageResolution.error).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: creature.id }))

    const cyclingCopy = { ...boulder, id: 'runaway-boulder-cycling' }
    seats[0].handCards.push(cyclingCopy)
    seats[0].mainDeck.push({ id: 'cycled-card', name: 'Replacement Draw' })
    seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    state.prioritySeatId = 1
    const cycling = cycleCard(seats, state, 1, cyclingCopy.id)
    expect(cycling.ok, cycling.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: cyclingCopy.id }))
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: 'cycled-card' }))
  })
})
