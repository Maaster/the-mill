import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy, manaOf } from './support/compiled'
import {
  getCardActivatedAbilityDefinition,
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  hasCrystalSkullHistoricPermission,
  isHistoricCard,
} from '../server/card-rules.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import {
  activateLandAbility,
  castSpell,
  playBasicLand,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'seat-1',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
  }
}

function createTurnState(): any {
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
  }
}

function createArtifact(id: string, name: string, oracleText: string): any {
  return {
    id,
    name,
    type_line: 'Artifact',
    mana_cost: '{2}',
    cmc: 2,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: oracleText,
    scryfall_uri: `local:${name}`,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
}

function createBasicLand(): any {
  return {
    id: 'forest',
    name: 'Forest',
    type_line: 'Basic Land — Forest',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: ['G'],
    oracle_text: '',
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
}

function queueEvent(seats: ReturnType<typeof createSeat>[], state: ReturnType<typeof createTurnState>, event: Record<string, unknown>) {
  const definitions = getBattlefieldTriggeredAbilities(seats, [event], state)
  return queueTriggeredAbilities(seats, state, [event], definitions)
}

describe('artifact library movement triggers', () => {
  it('resolves Mycosynth Wellspring entry search to hand with reveal', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const wellspring = createArtifact(
      'wellspring',
      'Mycosynth Wellspring',
      'When this artifact enters or is put into a graveyard from the battlefield, you may search your library for a basic land card, reveal it, put it into your hand, then shuffle.',
    )
    const forest = createBasicLand()
    seats[0].battlefieldCards.push(wellspring)
    seats[0].mainDeck.push(forest)
    const event = {
      type: 'permanent-entered',
      cardId: wellspring.id,
      seatId: 1,
      scryfallUri: wellspring.scryfall_uri,
    }

    expect(queueEvent(seats, state, event)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id, () => 0, false, state, seats)).toMatchObject({
      ok: true,
      found: true,
      destination: 'hand',
      revealedCardName: 'Forest',
    })
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: forest.id }))
  })

  it('resolves Mycosynth Wellspring graveyard movement search to hand', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const wellspring = createArtifact(
      'wellspring',
      'Mycosynth Wellspring',
      'When this artifact enters or is put into a graveyard from the battlefield, you may search your library for a basic land card, reveal it, put it into your hand, then shuffle.',
    )
    const forest = createBasicLand()
    seats[0].graveyardCards.push(wellspring)
    seats[0].graveyardCount = 1
    seats[0].mainDeck.push(forest)
    const event = {
      type: 'permanent-sacrificed',
      cardId: wellspring.id,
      name: wellspring.name,
      typeLine: wellspring.type_line,
      oracleText: wellspring.oracle_text,
      scryfallUri: wellspring.scryfall_uri,
      seatId: 1,
      destination: 'graveyard',
    }

    expect(queueEvent(seats, state, event)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id, () => 0, false, state, seats)).toMatchObject({
      ok: true,
      found: true,
      destination: 'hand',
      revealedCardName: 'Forest',
    })
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: forest.id }))
  })

  it('resolves Heaped Harvest entry search onto the battlefield tapped', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const harvest = createArtifact(
      'heaped-harvest',
      'Heaped Harvest',
      'When this artifact enters and when you sacrifice it, you may search your library for a basic land card, reveal it, put it onto the battlefield tapped, then shuffle.\n{2}, {T}, Sacrifice this artifact: You gain 3 life.',
    )
    const forest = createBasicLand()
    seats[0].battlefieldCards.push(harvest)
    seats[0].mainDeck.push(forest)
    const event = {
      type: 'permanent-entered',
      cardId: harvest.id,
      seatId: 1,
      scryfallUri: harvest.scryfall_uri,
    }

    expect(queueEvent(seats, state, event)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id, () => 0, false, state, seats)).toMatchObject({
      ok: true,
      found: true,
      destination: 'battlefieldTapped',
      revealedCardName: 'Forest',
    })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: forest.id,
      rotation: 90,
    }))
  })

  it('resolves Fountainport Bell entry search to the top of the library', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const bell = createArtifact(
      'fountainport-bell',
      'Fountainport Bell',
      'When this artifact enters, you may search your library for a basic land card, reveal it, then shuffle and put that card on top.\n{1}, Sacrifice this artifact: Draw a card.',
    )
    const forest = createBasicLand()
    seats[0].battlefieldCards.push(bell)
    seats[0].mainDeck.push(forest)
    const event = {
      type: 'permanent-entered',
      cardId: bell.id,
      seatId: 1,
      scryfallUri: bell.scryfall_uri,
    }

    expect(queueEvent(seats, state, event)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id, () => 0, false, state, seats)).toMatchObject({
      ok: true,
      found: true,
      destination: 'libraryTop',
      revealedCardName: 'Forest',
    })
    expect(seats[0].mainDeck.at(-1)).toMatchObject({ id: forest.id })
  })

  it('lets Horizon Spellbomb pay green to draw after its graveyard trigger', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const spellbomb = createArtifact(
      'horizon-spellbomb',
      'Horizon Spellbomb',
      '{2}, {T}, Sacrifice this artifact: Search your library for a basic land card, reveal it, put it into your hand, then shuffle.\nWhen this artifact is put into a graveyard from the battlefield, you may pay {G}. If you do, draw a card.',
    )
    expect(getCardSpellDefinition(spellbomb)?.permanentType).toBe('artifact')
    const topCard = { id: 'top-card', name: 'Top Card', type_line: 'Sorcery' }
    seats[0].graveyardCards.push(spellbomb)
    seats[0].graveyardCount = 1
    seats[0].mainDeck.push(topCard)
    seats[0].manaCounters.green = 1
    const event = {
      type: 'permanent-sacrificed',
      cardId: spellbomb.id,
      name: spellbomb.name,
      typeLine: spellbomb.type_line,
      oracleText: spellbomb.oracle_text,
      scryfallUri: spellbomb.scryfall_uri,
      seatId: 1,
      destination: 'graveyard',
    }

    expect(queueEvent(seats, state, event)).toBe(1)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
      turnState: {
        pendingKeywordChoice: {
          kind: 'effect-decision',
          decision: { type: 'payCost', mana: { green: 1 }, canPay: true },
        },
      },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    expect(seats[0].manaCounters.green).toBe(0)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: topCard.id }))
  })

  it('targets a card in any graveyard for Vessel of Endless Rest', () => {
    const seats = [createSeat(), { ...createSeat(), id: 2, resumeToken: 'seat-2' }]
    const state = createTurnState()
    const vessel = createArtifact(
      'vessel',
      'Vessel of Endless Rest',
      "When this artifact enters, put target card from a graveyard on the bottom of its owner's library.\n{T}: Add one mana of any color.",
    )
    const target = { id: 'target-card', name: 'Target Card', type_line: 'Sorcery', isToken: false }
    const existingBottom = { id: 'existing-bottom', name: 'Existing Bottom', type_line: 'Creature' }
    seats[0].battlefieldCards.push(vessel)
    seats[0].mainDeck.push(existingBottom)
    seats[1].graveyardCards.push(target)
    seats[1].graveyardCount = 1
    const event = {
      type: 'permanent-entered',
      cardId: vessel.id,
      seatId: 1,
      scryfallUri: vessel.scryfall_uri,
    }

    expect(getCardSpellDefinition(vessel)?.permanentType).toBe('artifact')
    expect(queueEvent(seats, state, event)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'graveyardCard',
      candidateCards: [expect.objectContaining({ id: target.id, seatId: 2 })],
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toEqual([])
    expect(seats[1].mainDeck.map((card) => card.id)).toEqual([target.id])
    expect(seats[0].mainDeck.map((card) => card.id)).toEqual([existingBottom.id])
  })

  it('casts Renegade Map entering tapped with its basic-land search available', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const map = createArtifact(
      'renegade-map',
      'Renegade Map',
      'This artifact enters tapped.\n{T}, Sacrifice this artifact: Search your library for a basic land card, reveal it, put it into your hand, then shuffle.',
    )
    seats[0].handCards.push(map)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 2
    const spell = getCardSpellDefinition(map)

    expect(spell?.permanentType).toBe('artifact')
    expect(castSpell(seats, state, 1, map.id, spell).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: map.id,
      rotation: 90,
    }))
  })

  it('resolves Thrór’s Map mandatory entry search to hand', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const map = createArtifact(
      'thrors-map',
      "Thrór's Map",
      'When this artifact enters, search your library for a basic land card, reveal it, put it into your hand, then shuffle.\n{2}, {T}: Draw a card, then discard a card.',
    )
    const forest = createBasicLand()
    seats[0].battlefieldCards.push(map)
    seats[0].mainDeck.push(forest)
    const event = {
      type: 'permanent-entered',
      cardId: map.id,
      seatId: 1,
      scryfallUri: map.scryfall_uri,
    }

    expect(getCardSpellDefinition(map)?.permanentType).toBe('artifact')
    expect(queueEvent(seats, state, event)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveLandcycling(seats[0], forest.id, () => 0, false, state, seats)).toMatchObject({
      ok: true,
      found: true,
      destination: 'hand',
      revealedCardName: 'Forest',
    })
  })

  it('resolves Everything Pizza’s mandatory basic-land entry search', () => {
      const seats = [createSeat()]
      const state = createTurnState()
      const pizza = createArtifact(
        'everything-pizza-test',
        'Everything Pizza',
        'When this artifact enters, search your library for a basic land card, reveal it, put it into your hand, then shuffle.\n{2}{W}{U}{B}{R}{G}, {T}, Sacrifice this artifact: Target player gains 3 life and draws a card. Each of your opponents discards a card. This artifact deals 3 damage to any target. Put three +1/+1 counters on up to one target creature.',
      )
      const forest = createBasicLand()
      seats[0].battlefieldCards.push(pizza)
      seats[0].mainDeck.push(forest)
      const event = {
        type: 'permanent-entered',
        cardId: pizza.id,
        seatId: 1,
        scryfallUri: pizza.scryfall_uri,
      }

      expect(getCardSpellDefinition(pizza)?.permanentType).toBe('artifact')
      expect(queueEvent(seats, state, event)).toBe(1)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(resolveLandcycling(seats[0], forest.id, () => 0, false, state, seats)).toMatchObject({
        ok: true,
        found: true,
        destination: 'hand',
        revealedCardName: 'Forest',
      })
    })

  it('resolves Everything Pizza’s player, damage, and optional creature-counter targets independently', () => {
    const seats = [createSeat(), { ...createSeat(), id: 2, resumeToken: 'seat-2' }]
    const state = createTurnState()
    const pizza = createArtifact(
      'everything-pizza-activation-test',
      'Everything Pizza',
      'When this artifact enters, search your library for a basic land card, reveal it, put it into your hand, then shuffle.\n{2}{W}{U}{B}{R}{G}, {T}, Sacrifice this artifact: Target player gains 3 life and draws a card. Each of your opponents discards a card. This artifact deals 3 damage to any target. Put three +1/+1 counters on up to one target creature.',
    )
    const damageTarget: any = {
      id: 'pizza-damage-target',
      name: 'Damage Target',
      type_line: 'Creature',
      power: '3',
      toughness: '10',
      cmc: 2,
    }
    const counterTarget: any = {
      id: 'pizza-counter-target',
      name: 'Counter Target',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
      cmc: 2,
    }
    const drawnCard = { id: 'pizza-drawn-card', name: 'Pizza Draw', type_line: 'Instant' }
    const discardedCard = { id: 'pizza-discarded-card', name: 'Pizza Discard', type_line: 'Sorcery' }
    seats[0].battlefieldCards.push(pizza)
    seats[1].battlefieldCards.push(damageTarget)
    seats[0].battlefieldCards.push(counterTarget)
    seats[1].mainDeck.push(drawnCard)
    seats[1].handCards.push(discardedCard)
    seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 2 }
    const activated = activateLandAbility(
      seats,
      state,
      1,
      pizza.id,
      0,
      damageTarget.id,
      undefined,
      2,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      counterTarget.id,
    )

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(43)
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: drawnCard.id }))
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 2 })
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: discardedCard.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(damageTarget.damageMarked).toBe(3)
    expect(counterTarget.plusOneCounters).toBe(3)
  })

  it('lets Everything Pizza damage a different player from its life-and-draw target', () => {
    const seats = [
      createSeat(),
      { ...createSeat(), id: 2, resumeToken: 'seat-2' },
      { ...createSeat(), id: 3, resumeToken: 'seat-3' },
    ]
    const state = createTurnState()
    const pizza = createArtifact(
      'everything-pizza-distinct-player-targets',
      'Everything Pizza',
      'When this artifact enters, search your library for a basic land card, reveal it, put it into your hand, then shuffle.\n{2}{W}{U}{B}{R}{G}, {T}, Sacrifice this artifact: Target player gains 3 life and draws a card. Each of your opponents discards a card. This artifact deals 3 damage to any target. Put three +1/+1 counters on up to one target creature.',
    )
    const drawnCard = { id: 'pizza-distinct-draw', name: 'Pizza Draw', type_line: 'Instant' }
    const discardedCard = { id: 'pizza-distinct-discard', name: 'Pizza Discard', type_line: 'Sorcery' }
    seats[0].battlefieldCards.push(pizza)
    seats[1].mainDeck.push(drawnCard)
    seats[1].handCards.push(discardedCard)
    seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 2 }

    const activated = activateLandAbility(
      seats,
      state,
      1,
      pizza.id,
      0,
      undefined,
      undefined,
      2,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      3,
    )

    expect(activated.ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(43)
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: drawnCard.id }))
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 2 })
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: discardedCard.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[2].lifeTotal).toBe(37)
  })

  it('rejects missing or illegal independent damage targets for Everything Pizza', () => {
    const seats = [createSeat(), { ...createSeat(), id: 2, resumeToken: 'seat-2' }]
    const state = createTurnState()
    const pizza = createArtifact(
      'everything-pizza-invalid-damage-target',
      'Everything Pizza',
      'When this artifact enters, search your library for a basic land card, reveal it, put it into your hand, then shuffle.\n{2}{W}{U}{B}{R}{G}, {T}, Sacrifice this artifact: Target player gains 3 life and draws a card. Each of your opponents discards a card. This artifact deals 3 damage to any target. Put three +1/+1 counters on up to one target creature.',
    )
    seats[0].battlefieldCards.push(pizza)
    const illegalDamagePermanent = createArtifact(
      'pizza-illegal-damage-permanent',
      'Noncreature Artifact',
      '',
    )
    seats[0].battlefieldCards.push(illegalDamagePermanent)
    seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 2 }
    const missingTarget = activateLandAbility(
      seats, state, 1, pizza.id, 0, undefined, undefined, 2,
    )
    expect(missingTarget.ok).toBe(false)

    const illegalPermanentTarget = activateLandAbility(
      seats,
      state,
      1,
      pizza.id,
      0,
      illegalDamagePermanent.id,
      undefined,
      2,
    )
    expect(illegalPermanentTarget.ok).toBe(false)

    const illegalTarget = activateLandAbility(
      seats,
      state,
      1,
      pizza.id,
      0,
      undefined,
      undefined,
      2,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      99,
    )
    expect(illegalTarget.ok).toBe(false)
  })

  it('targets an opponent nonland permanent for White Auracite’s linked exile trigger', () => {
      const seats = [createSeat(), { ...createSeat(), id: 2, resumeToken: 'seat-2' }]
      const state = createTurnState()
      const auracite = createArtifact(
        'white-auracite-test',
        'White Auracite',
        'When this artifact enters, exile target nonland permanent an opponent controls until this artifact leaves the battlefield.\n{T}: Add {W}.',
      )
      const target = {
        ...createArtifact(
          'opponent-target-test',
          'Wall of Blossoms',
          'Defender\nWhen this creature enters, draw a card.',
        ),
        type_line: 'Creature — Plant Wall',
        mana_cost: '{1}{G}',
        colors: ['G'],
        keywords: ['Defender'],
        power: '0',
        toughness: '4',
        ownerSeatId: 2,
      }
      const etbDraw = { id: 'auracite-etb-draw', name: 'ETB Draw', type_line: 'Instant' }
      seats[0].battlefieldCards.push(auracite)
      seats[1].battlefieldCards.push(target)
      seats[1].mainDeck.push(etbDraw)
      const event = {
        type: 'permanent-entered',
        cardId: auracite.id,
        seatId: 1,
        scryfallUri: auracite.scryfall_uri,
      }

      expect(getCardSpellDefinition(auracite)?.permanentType).toBe('artifact')
      expect(queueEvent(seats, state, event)).toBe(1)
      expect(triggerTargetView(state)).toMatchObject({
        kind: 'triggerTarget',
        targetKind: 'nonlandPermanent',
        candidateCards: [expect.objectContaining({ id: target.id, seatId: 2 })],
      })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: target.id }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[1].battlefieldCards).not.toContain(target)
      expect(seats[1].exileCards).toContainEqual(expect.objectContaining({
        id: target.id,
        exiledWithCardId: auracite.id,
      }))
      const leaves = sacrificePermanentForRules(seats, state, auracite.id)
      expect(leaves).not.toBeNull()
      expect(seats[1].exileCards).toEqual([])
      expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({ id: target.id }))
      expect(queueEvent(seats, state, leaves!.event)).toBe(1)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: etbDraw.id }))
  })

  it('can activate Stonespeaker Crystal to exile one targeted graveyard and draw', () => {
    const seats = [
      createSeat(),
      { ...createSeat(), id: 2, resumeToken: 'seat-2' },
      { ...createSeat(), id: 3, resumeToken: 'seat-3' },
    ]
    const state = createTurnState()
    const crystal = createArtifact(
      'stonespeaker-crystal-test',
      'Stonespeaker Crystal',
      "{T}: Add {C}{C}.\n{2}, {T}, Sacrifice this artifact: Exile any number of target players' graveyards. Draw a card.",
    )
    const targetCard = { id: 'target-graveyard-card', name: 'Target Card', type_line: 'Sorcery' }
    const secondTargetCard = { id: 'second-target-graveyard-card', name: 'Second Target Card', type_line: 'Instant' }
    const drawnCard = { id: 'drawn-card', name: 'Drawn Card', type_line: 'Instant' }
    seats[0].battlefieldCards.push(crystal)
    seats[0].mainDeck.push(drawnCard)
    seats[1].graveyardCards.push(targetCard)
    seats[1].graveyardCount = 1
    seats[2].graveyardCards.push(secondTargetCard)
    seats[2].graveyardCount = 1
    seats[0].manaCounters.colorless = 2
    const definition = getCardActivatedAbilityDefinition(crystal)

    expect(definition?.activatedAbilities).toHaveLength(2)
    expect(activateLandAbility(
      seats,
      state,
      1,
      crystal.id,
      1,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [2, 3],
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toEqual([])
    expect(seats[2].graveyardCards).toEqual([])
    expect(seats[1].exileCards).toContainEqual(expect.objectContaining({ id: targetCard.id }))
    expect(seats[2].exileCards).toContainEqual(expect.objectContaining({ id: secondTargetCard.id }))
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: drawnCard.id }))
  })

  it('uses Fabrication Foundry mana only for artifacts and returns one artifact within the exiled mana value', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const foundry = createArtifact(
      'fabrication-foundry-test',
      'Fabrication Foundry',
      '{T}: Add {W}. Spend this mana only to cast an artifact spell or activate an ability of an artifact source.\n{2}{W}, {T}, Exile one or more other artifacts you control with total mana value X: Return target artifact card with mana value X or less from your graveyard to the battlefield. Activate only as a sorcery.',
    )
    const costArtifact = {
      ...createArtifact('foundry-cost-test', 'Cost Artifact', ''),
      cmc: 2,
    }
    const targetArtifact = {
      ...createArtifact('foundry-target-test', 'Graveyard Artifact', ''),
      cmc: 2,
    }
    targetArtifact.ownerSeatId = 1
    seats[0].battlefieldCards.push(foundry, costArtifact)
    seats[0].graveyardCards.push(targetArtifact)
    seats[0].graveyardCount = 1
    seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    const definition = getCardActivatedAbilityDefinition(foundry)

    expect(getCardSpellDefinition(foundry)?.permanentType).toBe('artifact')
    expect(definition?.activatedAbilities?.[0].instructions).toContainEqual(
      legacy({ type: 'addMana', spellRestriction: 'artifact' }),
    )
    expect(definition?.activatedAbilities).toHaveLength(2)
    expect(activateLandAbility(
      seats,
      state,
      1,
      foundry.id,
      1,
      undefined,
      1,
      undefined,
      undefined,
      targetArtifact.id,
      undefined,
      undefined,
      undefined,
      ['foundry-cost-test'],
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: targetArtifact.id }))
    expect(seats[0].battlefieldCards.find((item) => item.id === targetArtifact.id)
      ?.finalityCounters).toBeUndefined()
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({
      id: costArtifact.id,
    }))
  })

  it('casts a Foundry-linked exile spell during its activated ability resolution', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const foundry = createArtifact(
      'forgers-foundry-test',
      "Forger's Foundry",
      "{T}: Add {U}. When you spend this mana to cast an instant or sorcery spell with mana value 3 or less, you may exile that spell instead of putting it into its owner's graveyard as it resolves.\n{3}{U}{U}, {T}: You may cast any number of spells from among cards exiled with this artifact without paying their mana costs. Activate only as a sorcery.",
    )
    const opt = {
      id: 'opt-test',
      name: 'Opt',
      type_line: 'Instant',
      mana_cost: '{U}',
      cmc: 1,
      colors: ['U'],
      keywords: [],
      oracle_text: 'Scry 1. Draw a card.',
      card_faces: [],
    }
    seats[0].battlefieldCards.push(foundry)
    seats[0].handCards.push(opt)
    seats[0].mainDeck.push({ ...createBasicLand(), id: 'opt-draw' })
    const foundryDefinition = getCardActivatedAbilityDefinition(foundry)
    const optDefinition = getCardSpellDefinition(opt)

    expect(foundryDefinition?.activatedAbilities).toHaveLength(2)
    expect(manaOf(foundryDefinition?.activatedAbilities?.[0].instructions[0]).spendEffect)
      .toEqual({ type: 'forgerFoundryReplacement' })
    expect(getCardSpellDefinition(foundry)?.permanentType).toBe('artifact')
    expect(optDefinition).toBeDefined()
    expect(activateLandAbility(seats, state, 1, foundry.id, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.blue).toBe(1)
    const cast = castSpell(
      seats,
      state,
      1,
      opt.id,
      optDefinition,
      {},
      getBattlefieldTriggeredAbilities,
      { forgerFoundryExile: true },
    )
    expect(cast.ok).toBe(true)
    expect(cast.stackObject?.exileOnResolve).toBe(true)
    const resolvedOpt = resolveTopOfStack(seats, state)
    expect(resolvedOpt.pendingInspectionChoice).toBe(true)
    expect(resolveInspection(seats[0], ['top'], [0])).toMatchObject({ ok: true })
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({
      id: opt.id,
      exiledWithCardId: foundry.id,
    }))

    foundry.rotation = 0
    seats[0].manaCounters = { white: 0, blue: 5, black: 0, red: 0, green: 0, colorless: 0 }
    const foundryActivated = activateLandAbility(seats, state, 1, foundry.id, 1)
    expect(foundryActivated.ok, JSON.stringify(foundryActivated)).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      chooserSeatId: 1,
      decision: { type: 'castOffer', options: [expect.objectContaining({ id: opt.id, seatId: 1, free: true })] },
    })

    const freeCast = castSpell(
      seats,
      state,
      1,
      opt.id,
      optDefinition,
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'effect' },
    )
    expect(freeCast.ok, JSON.stringify(freeCast)).toBe(true)
    expect(freeCast.stackObject).toMatchObject({
      kind: 'spell',
      cardSnapshot: { id: opt.id },
    })
    expect(freeCast.stackObject.cardSnapshot).not.toHaveProperty('exiledWithCardId')
    // No linked card is left, so the ability has finished.
    expect(state.pendingKeywordChoice).toBeNull()
    expect(state.stack).toHaveLength(1)
    expect(state.stack[0].cardSnapshot.id).toBe(opt.id)
  })

  it('allows multiple Foundry casts and refuses unrelated exile cards', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const foundry = createArtifact(
      'forgers-foundry-multiple-test',
      "Forger's Foundry",
      "{T}: Add {U}. When you spend this mana to cast an instant or sorcery spell with mana value 3 or less, you may exile that spell instead of putting it into its owner's graveyard as it resolves.\n{3}{U}{U}, {T}: You may cast any number of spells from among cards exiled with this artifact without paying their mana costs. Activate only as a sorcery.",
    )
    const optOne = {
      id: 'foundry-linked-opt-one',
      name: 'Opt',
      type_line: 'Instant',
      mana_cost: '{U}',
      cmc: 1,
      colors: ['U'],
      keywords: [],
      oracle_text: 'Scry 1. Draw a card.',
      card_faces: [],
    }
    const optTwo = { ...optOne, id: 'foundry-linked-opt-two' }
    const unrelated = { ...optOne, id: 'foundry-unrelated-opt', exiledWithCardId: 'other-source' }
    seats[0].battlefieldCards.push(foundry)
    seats[0].exileCards = []
    seats[0].exileCards.push(
      { ...optOne, exiledWithCardId: foundry.id },
      { ...optTwo, exiledWithCardId: foundry.id },
      unrelated,
    )
    seats[0].manaCounters.blue = 5

    expect(activateLandAbility(seats, state, 1, foundry.id, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options?.map((card) => card.id)).toEqual([
      optOne.id,
      optTwo.id,
    ])
    const optDefinition = getCardSpellDefinition(optOne)
    expect(castSpell(
      seats,
      state,
      1,
      unrelated.id,
      getCardSpellDefinition(unrelated),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'effect' },
    ).ok).toBe(false)
    for (const opt of [optOne, optTwo]) {
      expect(castSpell(
        seats,
        state,
        1,
        opt.id,
        optDefinition,
        {},
        getBattlefieldTriggeredAbilities,
        { sourceZone: 'effect' },
      ).ok, opt.id).toBe(true)
    }
    // Both linked cards were cast, so the ability has finished.
    expect(state.pendingKeywordChoice).toBeNull()
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: unrelated.id }))
    expect(state.stack.map((item) => item.cardSnapshot?.id)).toEqual([
      optOne.id,
      optTwo.id,
    ])
  })

  it('finishes Forger’s Foundry resolution when no linked spells are chosen', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const foundry = createArtifact(
      'forgers-foundry-no-choice-test',
      "Forger's Foundry",
      "{T}: Add {U}. When you spend this mana to cast an instant or sorcery spell with mana value 3 or less, you may exile that spell instead of putting it into its owner's graveyard as it resolves.\n{3}{U}{U}, {T}: You may cast any number of spells from among cards exiled with this artifact without paying their mana costs. Activate only as a sorcery.",
    )
    const unrelated = {
      id: 'foundry-no-choice-unrelated',
      name: 'Opt',
      type_line: 'Instant',
      mana_cost: '{U}',
      cmc: 1,
      colors: ['U'],
      keywords: [],
      oracle_text: 'Scry 1. Draw a card.',
      card_faces: [],
      exiledWithCardId: 'another-artifact',
    }
    seats[0].battlefieldCards.push(foundry)
    seats[0].exileCards = [unrelated]
    seats[0].manaCounters.blue = 5

    expect(activateLandAbility(seats, state, 1, foundry.id, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice).toBeUndefined()
    expect(state.stack).toEqual([])
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: unrelated.id }))
  })

  it('lets Pictures of Spider-Man reveal up to two creatures and bottoms the rest', () => {
      const seats = [createSeat()]
      const state = createTurnState()
      const pictures = createArtifact(
        'pictures',
        'Pictures of Spider-Man',
        'When this artifact enters, look at the top five cards of your library. You may reveal up to two creature cards from among them and put them into your hand. Put the rest on the bottom of your library in a random order.\n{1}, {T}, Sacrifice this artifact: Create a Treasure token.',
      )
      const firstCreature = { id: 'first-creature', name: 'First Creature', type_line: 'Creature — Bear' }
      const secondCreature = { id: 'second-creature', name: 'Second Creature', type_line: 'Creature — Wolf' }
      const otherCards = [
        { id: 'other-1', name: 'Other One', type_line: 'Sorcery' },
        { id: 'other-2', name: 'Other Two', type_line: 'Instant' },
        { id: 'other-3', name: 'Other Three', type_line: 'Enchantment' },
      ]
      seats[0].battlefieldCards.push(pictures)
      seats[0].mainDeck.push(...otherCards, firstCreature, secondCreature)
      const event = {
        type: 'permanent-entered',
        cardId: pictures.id,
        seatId: 1,
        scryfallUri: pictures.scryfall_uri,
      }

      expect(getCardSpellDefinition(pictures)?.permanentType).toBe('artifact')
      expect(queueEvent(seats, state, event)).toBe(1)
      expect(resolveTopOfStack(seats, state)).toMatchObject({
        ok: true,
        pendingKeywordChoice: true,
        turnState: {
          pendingKeywordChoice: {
            decision: {
              type: 'chooseObjects',
              options: expect.arrayContaining([
                expect.objectContaining({ id: firstCreature.id }),
                expect.objectContaining({ id: secondCreature.id }),
              ]),
              max: 2,
            },
          },
        },
      })
      expect(resolvePendingKeywordChoice(seats, state, 1, { values: [firstCreature.id, secondCreature.id] }).ok).toBe(true)
      expect(seats[0].handCards.map((card) => card.id)).toEqual([
        firstCreature.id,
        secondCreature.id,
      ])
      expect(seats[0].mainDeck.map((card) => card.id).sort()).toEqual(
        otherCards.map((card) => card.id).sort(),
      )
    })

    it('lets Planar Atlas inspect four cards and put one revealed land on top', () => {
      const seats = [createSeat()]
      const state = createTurnState()
      const atlas = createArtifact(
        'planar-atlas',
        'Planar Atlas',
        'This artifact enters tapped.\nWhen this artifact enters, you may look at the top four cards of your library. If you do, reveal up to one land card from among them, then put that card on top of your library and the rest on the bottom in a random order.\n{T}: Add {C}.',
      )
      const cards = [
        { id: 'card-1', name: 'Card One', type_line: 'Sorcery' },
        { id: 'land', name: 'Land Card', type_line: 'Land' },
        { id: 'card-3', name: 'Card Three', type_line: 'Instant' },
        { id: 'card-4', name: 'Card Four', type_line: 'Creature — Bear' },
      ]
      seats[0].battlefieldCards.push(atlas)
      seats[0].mainDeck.push(...cards)
      const event = {
        type: 'permanent-entered',
        cardId: atlas.id,
        seatId: 1,
        scryfallUri: atlas.scryfall_uri,
      }

      expect(getCardSpellDefinition(atlas)?.permanentType).toBe('artifact')
      expect(queueEvent(seats, state, event)).toBe(1)
      expect(resolveTopOfStack(seats, state)).toMatchObject({
        ok: true,
        pendingKeywordChoice: true,
        turnState: {
          pendingKeywordChoice: {
            kind: 'effect-decision',
            decision: { type: 'yesNo', prompt: 'You may look at the top 4 cards of your library.' },
          },
        },
      })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })).toMatchObject({ ok: true })
      expect(seats[0].pendingInspection).toBe('planarAtlas')
      const inspectedCards = seats[0].mainDeck.slice(-4).reverse()
      const landIndex = inspectedCards.findIndex((card) => card.id === 'land')
      const placements = inspectedCards.map((_, index) =>
        index === landIndex ? 'top' as const : 'bottom' as const)
      expect(resolveInspection(seats[0], placements, [0, 1, 2, 3]).ok).toBe(true)
      expect(seats[0].mainDeck.at(-1)).toMatchObject({ id: 'land' })
      expect(seats[0].mainDeck.map((card) => card.id).sort()).toEqual(
        cards.map((card) => card.id).sort(),
      )
    })

    it('lets Orb of Dragonkind choose a Dragon from the top seven and bottoms the rest', () => {
      const seats = [createSeat()]
      const state = createTurnState()
      const orb = createArtifact(
        'orb',
        'Orb of Dragonkind',
        '{1}, {T}: Add two mana in any combination of colors. Spend this mana only to cast Dragon spells or activate abilities of Dragons.\n{R}, {T}, Sacrifice this artifact: Look at the top seven cards of your library. You may reveal a Dragon card from among them and put it into your hand. Put the rest on the bottom of your library in a random order.',
      )
      const dragon = { id: 'dragon', name: 'Dragon Card', type_line: 'Creature — Dragon' }
      const otherCards = Array.from({ length: 6 }, (_, index) => ({
        id: `other-${index}`,
        name: `Other ${index}`,
        type_line: 'Sorcery',
      }))
      seats[0].manaCounters.red = 1
      seats[0].battlefieldCards.push(orb)
      seats[0].mainDeck.push(...otherCards, dragon)

      expect(getCardSpellDefinition(orb)?.permanentType).toBe('artifact')
      expect(activateLandAbility(seats, state, 1, orb.id, 1)).toMatchObject({ ok: true })
      expect(resolveTopOfStack(seats, state)).toMatchObject({
        ok: true,
        pendingKeywordChoice: true,
        turnState: {
          pendingKeywordChoice: {
            decision: { type: 'chooseObjects', options: [expect.objectContaining({ id: dragon.id })] },
          },
        },
      })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: dragon.id }).ok).toBe(true)
      expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: dragon.id }))
      expect(seats[0].mainDeck.map((card) => card.id).sort()).toEqual(
        otherCards.map((card) => card.id).sort(),
      )
    })

    it('imprints a nonartifact, nonland card with Chrome Mox and limits its mana choice to that card colors', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const chromeMox = createArtifact(
      'chrome-mox',
      'Chrome Mox',
      'Imprint — When this artifact enters, you may exile a nonartifact, nonland card from your hand.\n{T}: Add one mana of any of the exiled card\'s colors.',
    )
    chromeMox.mana_cost = '{0}'
    chromeMox.cmc = 0
    const spell = {
      ...createArtifact('imprint-spell', 'Red Spell', ''),
      type_line: 'Instant',
      colors: ['R'],
    }
    const otherArtifact = createArtifact('other-artifact', 'Other Artifact', '')
    seats[0].battlefieldCards.push(chromeMox)
    seats[0].handCards.push(spell, otherArtifact)
    seats[0].handCount = seats[0].handCards.length

    expect(queueEvent(seats, state, {
      type: 'permanent-entered',
      cardId: chromeMox.id,
      seatId: 1,
      scryfallUri: chromeMox.scryfall_uri,
    })).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ value: spell.id }), { value: 'decline', label: 'Decline' }])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: spell.id }).ok).toBe(true)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({
      id: spell.id,
      exiledWithCardId: chromeMox.id,
    }))
    expect(chromeMox.imprintedCardColors).toEqual(['R'])

    expect(activateLandAbility(
      seats, state, 1, chromeMox.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, 'blue',
    ).ok).toBe(false)
    expect(activateLandAbility(
      seats, state, 1, chromeMox.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, 'red',
    ).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters).toMatchObject({ red: 1, blue: 0 })
    expect(sacrificePermanentForRules(seats, state, chromeMox.id)).not.toBeNull()
    expect(chromeMox.imprintedCardColors).toBeUndefined()
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({
      id: spell.id,
      exiledWithCardId: chromeMox.id,
    }))
  })

  it('lets Crystal Skull play a historic land from the top of its controller’s library', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const skull = createArtifact(
      'crystal-skull',
      'Crystal Skull, Isu Spyglass',
      'You may look at the top card of your library any time.\nYou may play historic lands and cast historic spells from the top of your library. (Artifacts, legendaries, and Sagas are historic.)\n{T}: Add {U}.',
    )
    const forest = createBasicLand()
    seats[0].battlefieldCards.push(skull)
    seats[0].mainDeck.push(forest)

    expect(hasCrystalSkullHistoricPermission(seats[0])).toBe(true)
    expect(isHistoricCard(forest)).toBe(false)
    expect(playBasicLand(seats, state, seats[0].id, forest.id, { sourceZone: 'libraryTop' }).ok).toBe(false)
    forest.type_line = 'Legendary Basic Land — Forest'
    expect(isHistoricCard(forest)).toBe(true)
    const playResponse = playBasicLand(seats, state, seats[0].id, forest.id, { sourceZone: 'libraryTop' })
    expect(playResponse).toMatchObject({ ok: true })
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: forest.id }))
  })

  it('casts only a historic spell from the top of the library with Crystal Skull', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const skull = createArtifact(
      'crystal-skull',
      'Crystal Skull, Isu Spyglass',
      'You may look at the top card of your library any time.\nYou may play historic lands and cast historic spells from the top of your library. (Artifacts, legendaries, and Sagas are historic.)\n{T}: Add {U}.',
    )
    const spell = {
      id: 'historic-spell',
      name: 'Historic Spell',
      type_line: 'Legendary Instant',
      mana_cost: '',
      cmc: 0,
      keywords: [],
    }
    seats[0].battlefieldCards.push(skull)
    seats[0].mainDeck.push(spell)

    expect(castSpell(
      seats,
      state,
      seats[0].id,
      spell.id,
      { speed: 'instant', manaCost: { generic: 0 }, instructions: [] },
      {},
      [],
      { sourceZone: 'libraryTop' },
    ).ok).toBe(true)
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(state.stack).toContainEqual(expect.objectContaining({
      cardSnapshot: expect.objectContaining({ id: spell.id }),
    }))
  })

  it('rejects nonhistoric spells from the library top', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const skull = createArtifact(
      'crystal-skull',
      'Crystal Skull, Isu Spyglass',
      'You may look at the top card of your library any time.\nYou may play historic lands and cast historic spells from the top of your library. (Artifacts, legendaries, and Sagas are historic.)\n{T}: Add {U}.',
    )
    const spell = {
      id: 'ordinary-spell',
      name: 'Ordinary Spell',
      type_line: 'Instant',
      mana_cost: '',
      cmc: 0,
      keywords: [],
    }
    seats[0].battlefieldCards.push(skull)
    seats[0].mainDeck.push(spell)

    expect(castSpell(
      seats,
      state,
      seats[0].id,
      spell.id,
      { speed: 'instant', manaCost: { generic: 0 }, instructions: [] },
      {},
      [],
      { sourceZone: 'libraryTop' },
    )).toMatchObject({ ok: false })
    expect(seats[0].mainDeck).toContainEqual(expect.objectContaining({ id: spell.id }))
  })
})
